"""Populate verified national team flag URLs from FlagCDN (public domain)."""

import os
from pathlib import Path

import psycopg2
from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent

NATIONAL_TEAM_ISO = {
    "Afghanistan": "af",
    "Argentina": "ar",
    "Australia": "au",
    "Austria": "at",
    "Bahamas": "bs",
    "Bahrain": "bh",
    "Bangladesh": "bd",
    "Belgium": "be",
    "Belize": "bz",
    "Bermuda": "bm",
    "Bhutan": "bt",
    "Botswana": "bw",
    "Brazil": "br",
    "Bulgaria": "bg",
    "Cambodia": "kh",
    "Cameroon": "cm",
    "Canada": "ca",
    "Cayman Islands": "ky",
    "Chile": "cl",
    "China": "cn",
    "Cook Islands": "ck",
    "Costa Rica": "cr",
    "Croatia": "hr",
    "Cyprus": "cy",
    "Czech Republic": "cz",
    "Denmark": "dk",
    "England": "gb-eng",
    "Estonia": "ee",
    "Eswatini": "sz",
    "Fiji": "fj",
    "Finland": "fi",
    "France": "fr",
    "Gambia": "gm",
    "Germany": "de",
    "Ghana": "gh",
    "Gibraltar": "gi",
    "Greece": "gr",
    "Guernsey": "gg",
    "Hong Kong": "hk",
    "Hungary": "hu",
    "India": "in",
    "Indonesia": "id",
    "Ireland": "ie",
    "Isle of Man": "im",
    "Israel": "il",
    "Italy": "it",
    "Japan": "jp",
    "Jersey": "je",
    "Kenya": "ke",
    "Kuwait": "kw",
    "Lesotho": "ls",
    "Luxembourg": "lu",
    "Malawi": "mw",
    "Malaysia": "my",
    "Maldives": "mv",
    "Mali": "ml",
    "Malta": "mt",
    "Mexico": "mx",
    "Mongolia": "mn",
    "Mozambique": "mz",
    "Myanmar": "mm",
    "Namibia": "na",
    "Nepal": "np",
    "Netherlands": "nl",
    "New Zealand": "nz",
    "Nigeria": "ng",
    "Norway": "no",
    "Oman": "om",
    "Pakistan": "pk",
    "Panama": "pa",
    "Papua New Guinea": "pg",
    "Peru": "pe",
    "Philippines": "ph",
    "Portugal": "pt",
    "Qatar": "qa",
    "Romania": "ro",
    "Rwanda": "rw",
    "Samoa": "ws",
    "Saudi Arabia": "sa",
    "Scotland": "gb-sct",
    "Serbia": "rs",
    "Seychelles": "sc",
    "Sierra Leone": "sl",
    "Singapore": "sg",
    "South Africa": "za",
    "South Korea": "kr",
    "Spain": "es",
    "Sri Lanka": "lk",
    "St Helena": "sh",
    "Suriname": "sr",
    "Sweden": "se",
    "Switzerland": "ch",
    "Tanzania": "tz",
    "Thailand": "th",
    "Turkey": "tr",
    "Uganda": "ug",
    "United Arab Emirates": "ae",
    "United States of America": "us",
    "USA": "us",
    "Vanuatu": "vu",
    "Wales": "gb-wls",
    "Zimbabwe": "zw",
}


def main() -> None:
    load_dotenv(PROJECT_ROOT / "backend" / ".env")
    db_url = os.getenv("DATABASE_URL", "").split("?")[0]
    conn = psycopg2.connect(db_url)
    updated = 0
    with conn.cursor() as cur:
        for team_name, iso_code in NATIONAL_TEAM_ISO.items():
            logo_url = f"https://flagcdn.com/w80/{iso_code}.png"
            cur.execute(
                """
                UPDATE teams
                SET logo_url = %s,
                    image_source = 'flagcdn',
                    country = COALESCE(country, %s)
                WHERE name = %s AND logo_url IS NULL
                """,
                (logo_url, team_name, team_name),
            )
            updated += cur.rowcount
        conn.commit()
    conn.close()
    print(f"Updated {updated} national team records with FlagCDN logos.")


if __name__ == "__main__":
    main()
