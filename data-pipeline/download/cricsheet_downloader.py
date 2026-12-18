"""Cricsheet official JSON archive downloader and extractor."""

import json
import os
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Any

import requests
from tqdm import tqdm

DEFAULT_CRICSHEET_URL = "https://cricsheet.org/downloads/all_json.zip"


def is_valid_zip(zip_path: Path) -> bool:
    """Verify that a local ZIP file exists and has a readable central directory."""
    if not zip_path.exists() or zip_path.stat().st_size < 1024:
        return False
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            return len(zf.namelist()) > 0
    except zipfile.BadZipFile:
        return False


def download_archive(
    url: str,
    dest_zip: Path,
    max_retries: int = 3,
    force: bool = False,
) -> Dict[str, Any]:
    """Download Cricsheet all_json.zip with progress and retry support."""
    dest_zip.parent.mkdir(parents=True, exist_ok=True)

    if not force and is_valid_zip(dest_zip):
        return {
            "downloaded": False,
            "skipped_reason": "valid_local_archive_exists",
            "zip_path": str(dest_zip),
            "size_bytes": dest_zip.stat().st_size,
            "source_url": url,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }

    tmp_path = dest_zip.with_suffix(".zip.part")
    last_error = None

    for attempt in range(1, max_retries + 1):
        try:
            with requests.get(url, stream=True, timeout=60) as resp:
                resp.raise_for_status()
                total_size = int(resp.headers.get("content-length", 0))
                with open(tmp_path, "wb") as f, tqdm(
                    total=total_size,
                    unit="B",
                    unit_scale=True,
                    desc=f"Downloading Cricsheet (attempt {attempt}/{max_retries})",
                ) as pbar:
                    for chunk in resp.iter_content(chunk_size=1024 * 256):
                        if chunk:
                            f.write(chunk)
                            pbar.update(len(chunk))

            if not is_valid_zip(tmp_path):
                raise zipfile.BadZipFile("Downloaded file failed ZIP validation")

            tmp_path.replace(dest_zip)
            return {
                "downloaded": True,
                "zip_path": str(dest_zip),
                "size_bytes": dest_zip.stat().st_size,
                "source_url": url,
                "downloaded_at": datetime.now(timezone.utc).isoformat(),
            }
        except Exception as exc:
            last_error = exc
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            if attempt < max_retries:
                wait_s = 2 ** attempt
                print(f"Download attempt {attempt} failed: {exc}. Retrying in {wait_s}s...")
                time.sleep(wait_s)

    raise RuntimeError(f"Failed to download Cricsheet archive after {max_retries} attempts: {last_error}")


def extract_archive(zip_path: Path, extract_dir: Path, force: bool = False) -> Dict[str, Any]:
    """Extract JSON match files from Cricsheet ZIP and count actual matches."""
    extract_dir.mkdir(parents=True, exist_ok=True)
    existing_json = list(extract_dir.glob("*.json"))

    if not force and len(existing_json) > 0:
        return {
            "extracted": False,
            "skipped_reason": "json_files_already_extracted",
            "extract_dir": str(extract_dir),
            "actual_archive_json_count": len(existing_json),
        }

    with zipfile.ZipFile(zip_path, "r") as zf:
        json_members = [m for m in zf.namelist() if m.endswith(".json")]
        for member in tqdm(json_members, desc="Extracting Cricsheet JSONs", unit="file"):
            zf.extract(member, extract_dir)

    extracted_files = list(extract_dir.glob("*.json"))
    return {
        "extracted": True,
        "extract_dir": str(extract_dir),
        "actual_archive_json_count": len(extracted_files),
        "extracted_at": datetime.now(timezone.utc).isoformat(),
    }


def ensure_cricsheet_data(
    raw_dir: Path,
    url: str = DEFAULT_CRICSHEET_URL,
    force_download: bool = False,
    force_extract: bool = False,
) -> Dict[str, Any]:
    """Ensure Cricsheet archive is downloaded, extracted, and manifested."""
    zip_path = raw_dir / "all_json.zip"
    json_dir = raw_dir / "json"

    dl_info = download_archive(url=url, dest_zip=zip_path, force=force_download)
    ext_info = extract_archive(zip_path=zip_path, extract_dir=json_dir, force=force_extract or dl_info["downloaded"])

    manifest = {
        "source_url": url,
        "download": dl_info,
        "extract": ext_info,
        "actual_total_matches_in_archive": ext_info["actual_archive_json_count"],
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    manifest_path = raw_dir / "download_manifest.json"
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    return manifest
