"""
Split the HR handbook PDF into one text blob per page and upload to Azure Blob Storage.

    python scripts/split_handbook.py "handbook/Team Member Handbook 2026.pdf"

Why per-page: citations must show a page number, and the Azure blob indexer treats a PDF
as one continuous document, losing page boundaries. Splitting first is the only way to
attach a page number to each chunk.

Each page is uploaded as .txt with metadata the indexer maps into the index:
    title       document title shown in citations
    pagenumber  the PRINTED page number, not the PDF position (see below)
    sourceurl   SharePoint link employees can open

Printed vs PDF page numbers: the handbook's front matter uses roman numerals, so PDF page
12 carries the printed number "8". Citing the PDF position would send employees to the
wrong page, so the printed number is parsed from the top of each page and used instead.
"""

import os
import re
import sys
import unicodedata

import fitz  # PyMuPDF
from azure.storage.blob import BlobServiceClient, ContentSettings

DOC_TITLE = "Team Member Handbook 2026"
# The SharePoint viewer URL employees already use to read the handbook, not the raw file
# path. Citations link here so the bot points at the same canonical copy HR publishes,
# rather than at a separate copy that could drift out of date.
SOURCE_URL = (
    "https://tannerco.sharepoint.com/sites/PoliciesProcedures/Human%20Resources/"
    "Forms/AllItems.aspx"
    "?id=%2Fsites%2FPoliciesProcedures%2FHuman%20Resources%2F"
    "Team%20Member%20Handbook%202026%2Epdf"
    "&parent=%2Fsites%2FPoliciesProcedures%2FHuman%20Resources"
)

# Symbol-font bullets extract as U+F0B7, a Private Use Area code point with no meaning
# outside the original font. There are ~199 in this handbook, all on procedural lists.
# Left as-is they become noise in the embedded text, so they are normalized to a bullet.
PUA_REPLACEMENTS = {"": "•", "": "•", "": "•"}


# Typographic characters that survive NFKC but render as mojibake downstream. Mapped to
# ASCII so the embedded text matches how employees type their questions.
PUNCTUATION_REPLACEMENTS = {
    "‘": "'", "’": "'",   # smart single quotes
    "“": '"', "”": '"',   # smart double quotes
    "–": "-", "—": "-",   # en / em dash
    "…": "...",                 # ellipsis
    " ": " ",                   # non-breaking space
}


def clean_text(raw: str) -> str:
    for bad, good in PUA_REPLACEMENTS.items():
        raw = raw.replace(bad, good)
    for bad, good in PUNCTUATION_REPLACEMENTS.items():
        raw = raw.replace(bad, good)
    # Drop any remaining Private Use Area characters rather than embedding gibberish.
    raw = "".join(ch for ch in raw if not (0xE000 <= ord(ch) <= 0xF8FF))
    raw = unicodedata.normalize("NFKC", raw)
    # Collapse the runs of blank lines left by PDF extraction.
    raw = re.sub(r"\n{3,}", "\n\n", raw)
    return raw.strip()


def is_table_of_contents(text: str) -> bool:
    """Detect table-of-contents pages by their dotted leader lines.

    TOC pages are actively harmful in the index: they contain every section name in the
    handbook, so they match many queries superficially while answering nothing. Measured
    on this handbook, TOC pages carry 27-29 dotted-leader runs and real content pages
    carry zero, so the threshold is not delicate.
    """
    return len(re.findall(r"\.{4,}", text)) >= 10


def printed_page_number(text: str, pdf_index: int) -> int | None:
    """Parse the printed page number from the first line.

    Returns None for front matter (roman numerals) and for pages with no number, so those
    pages are cited without one rather than with a wrong one.
    """
    first_line = text.split("\n", 1)[0].strip()
    if re.fullmatch(r"\d{1,3}", first_line):
        return int(first_line)
    return None


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2

    pdf_path = sys.argv[1]
    if not os.path.exists(pdf_path):
        print(f"File not found: {pdf_path}")
        return 1

    conn = os.environ.get("AZURE_STORAGE_CONNECTION_STRING")
    container_name = os.environ.get("HR_CONTENT_CONTAINER", "hr-content")
    if not conn:
        print("AZURE_STORAGE_CONNECTION_STRING is not set.")
        return 1

    service = BlobServiceClient.from_connection_string(conn)
    container = service.get_container_client(container_name)
    if not container.exists():
        container.create_container()
        print(f"Created container '{container_name}'.")
    else:
        # Clear previous blobs for this document. Without this, pages that are now excluded
        # (or renumbered by an edited handbook) linger and get re-indexed.
        stale = [b.name for b in container.list_blobs(name_starts_with="handbook-2026/")]
        for name in stale:
            container.delete_blob(name)
        if stale:
            print(f"Removed {len(stale)} previously uploaded page blobs.")

    doc = fitz.open(pdf_path)
    uploaded = 0
    skipped = 0
    no_number = 0

    for i, page in enumerate(doc):
        text = clean_text(page.get_text())

        # Cover pages and separators carry no policy content. Indexing them adds chunks
        # that can only dilute retrieval.
        if len(text) < 100:
            skipped += 1
            print(f"  skip  PDF page {i + 1:>3}  (cover/short, {len(text)} chars)")
            continue

        # Table of contents pages match many queries without answering any of them.
        if is_table_of_contents(text):
            skipped += 1
            print(f"  skip  PDF page {i + 1:>3}  (table of contents, {len(text)} chars)")
            continue

        printed = printed_page_number(text, i)
        if printed is None:
            no_number += 1

        blob_name = f"handbook-2026/page-{i + 1:03d}.txt"
        metadata = {
            "title": DOC_TITLE,
            "sourceurl": SOURCE_URL,
        }
        if printed is not None:
            metadata["pagenumber"] = str(printed)

        container.upload_blob(
            name=blob_name,
            data=text.encode("utf-8"),
            overwrite=True,
            metadata=metadata,
            content_settings=ContentSettings(content_type="text/plain; charset=utf-8"),
        )
        uploaded += 1
        label = f"p.{printed}" if printed is not None else "no page number"
        print(f"  ok    PDF page {i + 1:>3} -> {blob_name}  ({len(text)} chars, {label})")

    print(
        f"\nUploaded {uploaded} pages to '{container_name}', skipped {skipped} short pages."
    )
    if no_number:
        print(f"{no_number} pages had no printed page number and will be cited without one.")
    print("Now run: npx ts-node src/ingest.ts")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
