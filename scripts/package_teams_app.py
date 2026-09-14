"""
Build the Teams app package (zip) for submission to Teams Admin Center.

    npm run package

Produces appPackage/build/appPackage.dev.zip containing:
    manifest.json   (placeholders substituted with real ids)
    tanner_192.png  (color icon)
    tanner_32.png   (outline icon)

The manifest in appPackage/ is the template and keeps its ${{...}} placeholders so it stays
environment-agnostic in git. This script resolves them from env/.env.dev(.user) and writes
the resolved copy into build/, which is gitignored.

TEAMS_APP_ID is the identity of the Teams *app*, distinct from BOT_ID (the Entra app
registration). It must stay stable across submissions: changing it makes Teams Admin Center
treat the upload as a brand new app rather than an update, so users would see a duplicate.
It is generated once and persisted to env/.env.dev.
"""

import io
import json
import os
import re
import sys
import uuid
import zipfile

APP_PACKAGE_DIR = "appPackage"
BUILD_DIR = os.path.join(APP_PACKAGE_DIR, "build")
ICONS = ["tanner_192.png", "tanner_32.png"]


def read_env(path: str) -> dict:
    values = {}
    if not os.path.exists(path):
        return values
    for line in io.open(path, encoding="utf-8"):
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip()
    return values


def ensure_teams_app_id() -> str:
    """Return the persisted Teams app id, generating and saving one on first run."""
    env_path = os.path.join("env", ".env.dev")
    existing = read_env(env_path).get("TEAMS_APP_ID")
    if existing:
        return existing

    app_id = str(uuid.uuid4())
    with io.open(env_path, "a", encoding="utf-8") as handle:
        handle.write(
            "\n# Identity of the Teams app (NOT the bot's Entra app id). Must stay stable:\n"
            "# changing it makes Teams Admin Center treat an upload as a new app, not an update.\n"
            f"TEAMS_APP_ID={app_id}\n"
        )
    print(f"Generated TEAMS_APP_ID={app_id} and saved to {env_path}")
    return app_id


def bump_version() -> str:
    """Increment the manifest patch version in place.

    Teams Admin Center rejects an upload whose version matches one already published, so any
    re-upload of a changed package needs a bump. TEAMS_APP_ID stays the same, which is what
    makes the upload an update rather than a duplicate app.
    """
    manifest_path = os.path.join(APP_PACKAGE_DIR, "manifest.json")
    manifest = json.load(io.open(manifest_path, encoding="utf-8"))
    parts = manifest["version"].split(".")
    while len(parts) < 3:
        parts.append("0")
    parts[2] = str(int(parts[2]) + 1)
    manifest["version"] = ".".join(parts)
    io.open(manifest_path, "w", encoding="utf-8").write(json.dumps(manifest, indent=4) + "\n")
    print(f"Bumped manifest version to {manifest['version']}")
    return manifest["version"]


def main() -> int:
    if "--bump" in sys.argv:
        bump_version()

    env = {}
    env.update(read_env(os.path.join("env", ".env.dev")))
    env.update(read_env(os.path.join("env", ".env.dev.user")))
    env["TEAMS_APP_ID"] = ensure_teams_app_id()

    bot_id = env.get("BOT_ID")
    if not bot_id or bot_id.startswith("<"):
        print("BOT_ID is not set in env/.env.dev.user.")
        return 1

    manifest_path = os.path.join(APP_PACKAGE_DIR, "manifest.json")
    raw = io.open(manifest_path, encoding="utf-8").read()

    # Substitute ${{NAME}} placeholders.
    def substitute(match: "re.Match") -> str:
        name = match.group(1)
        value = env.get(name)
        if not value:
            raise SystemExit(f"manifest placeholder ${{{{{name}}}}} has no value in env/")
        return value

    resolved = re.sub(r"\$\{\{(\w+)\}\}", substitute, raw)

    # Fail loudly rather than shipping a manifest Teams will reject.
    manifest = json.loads(resolved)
    for field, value in [("id", manifest["id"]), ("botId", manifest["bots"][0]["botId"])]:
        if not re.fullmatch(r"[0-9a-fA-F-]{36}", value):
            print(f"manifest {field} is not a GUID: {value!r}")
            return 1
    if manifest["id"] == manifest["bots"][0]["botId"]:
        print("manifest id and botId must differ (Teams app id vs Entra app id).")
        return 1

    os.makedirs(BUILD_DIR, exist_ok=True)
    out_manifest = os.path.join(BUILD_DIR, "manifest.dev.json")
    io.open(out_manifest, "w", encoding="utf-8").write(json.dumps(manifest, indent=4))

    zip_path = os.path.join(BUILD_DIR, "appPackage.dev.zip")
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as archive:
        # Teams requires manifest.json at the archive root, not in a subfolder.
        archive.write(out_manifest, "manifest.json")
        for icon in ICONS:
            icon_path = os.path.join(APP_PACKAGE_DIR, icon)
            if not os.path.exists(icon_path):
                print(f"Missing icon: {icon_path}")
                return 1
            archive.write(icon_path, icon)

    size = os.path.getsize(zip_path)
    print(f"\nBuilt {zip_path} ({size:,} bytes)")
    print(f"  app name : {manifest['name']['short']}")
    print(f"  version  : {manifest['version']}")
    print(f"  Teams id : {manifest['id']}")
    print(f"  bot id   : {manifest['bots'][0]['botId']}")
    print("\nUpload this zip in Teams Admin Center > Teams apps > Manage apps > Upload new app.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
