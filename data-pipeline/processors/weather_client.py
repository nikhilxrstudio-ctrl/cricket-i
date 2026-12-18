"""Open-Meteo Geocoding and Historical Weather Archive integration (non-blocking)."""

import os
from datetime import date, timedelta
from typing import Any, Dict, Optional, Tuple

import requests


class OpenMeteoClient:
    """Client for Open-Meteo geocoding and historical weather archive."""

    def __init__(
        self,
        archive_url: str = "https://archive-api.open-meteo.com/v1/archive",
        geocoding_url: str = "https://geocoding-api.open-meteo.com/v1/search",
        enabled: Optional[bool] = None,
    ) -> None:
        if enabled is None:
            env_enabled = os.getenv("ENABLE_WEATHER_SYNC", "true").lower() == "true"
            commercial_mode = os.getenv("DEPLOYMENT_MODE", "non_commercial").lower() == "commercial"
            self.enabled = env_enabled and not commercial_mode
        else:
            self.enabled = enabled

        self.archive_url = archive_url
        self.geocoding_url = geocoding_url
        self._geo_cache: Dict[str, Optional[Tuple[float, float, Optional[str]]]] = {}
        self._weather_cache: Dict[Tuple[float, float, str], Optional[Dict[str, Any]]] = {}

    def geocode_city(self, city: Optional[str]) -> Optional[Tuple[float, float, Optional[str]]]:
        """Resolve a city name to (latitude, longitude, timezone) via Open-Meteo Geocoding API."""
        if not self.enabled or not city:
            return None

        key = city.strip().lower()
        if key in self._geo_cache:
            return self._geo_cache[key]

        try:
            resp = requests.get(
                self.geocoding_url,
                params={"name": city, "count": 1, "language": "en", "format": "json"},
                timeout=10,
            )
            resp.raise_for_status()
            results = resp.json().get("results") or []
            if results:
                r0 = results[0]
                coords = (float(r0["latitude"]), float(r0["longitude"]), r0.get("timezone"))
                self._geo_cache[key] = coords
                return coords
        except Exception:
            pass

        self._geo_cache[key] = None
        return None

    def fetch_match_weather(
        self,
        latitude: Optional[float],
        longitude: Optional[float],
        match_date: date,
    ) -> Optional[Dict[str, Any]]:
        """Fetch historical daily-representative weather (midday/mean) from Open-Meteo Archive."""
        if not self.enabled or latitude is None or longitude is None:
            return None

        # Open-Meteo ERA5 archive typically lags ~5 days behind today
        if match_date > (date.today() - timedelta(days=5)):
            return None

        date_str = match_date.isoformat()
        cache_key = (round(latitude, 3), round(longitude, 3), date_str)
        if cache_key in self._weather_cache:
            return self._weather_cache[cache_key]

        try:
            resp = requests.get(
                self.archive_url,
                params={
                    "latitude": latitude,
                    "longitude": longitude,
                    "start_date": date_str,
                    "end_date": date_str,
                    "hourly": "temperature_2m,relative_humidity_2m,precipitation,rain,wind_speed_10m,wind_direction_10m",
                    "timezone": "auto",
                },
                timeout=15,
            )
            resp.raise_for_status()
            hourly = resp.json().get("hourly") or {}
            temps = [v for v in (hourly.get("temperature_2m") or []) if v is not None]
            hums = [v for v in (hourly.get("relative_humidity_2m") or []) if v is not None]
            precips = [v for v in (hourly.get("precipitation") or []) if v is not None]
            rains = [v for v in (hourly.get("rain") or []) if v is not None]
            winds = [v for v in (hourly.get("wind_speed_10m") or []) if v is not None]
            dirs = [v for v in (hourly.get("wind_direction_10m") or []) if v is not None]

            if not temps:
                self._weather_cache[cache_key] = None
                return None

            result = {
                "temperature_c": round(sum(temps) / len(temps), 2),
                "relative_humidity_pct": round(sum(hums) / len(hums), 2) if hums else None,
                "precipitation_mm": round(sum(precips), 2) if precips else None,
                "rain_mm": round(sum(rains), 2) if rains else None,
                "wind_speed_kmh": round(sum(winds) / len(winds), 2) if winds else None,
                "wind_direction_deg": round(sum(dirs) / len(dirs), 1) if dirs else None,
            }
            self._weather_cache[cache_key] = result
            return result
        except Exception:
            self._weather_cache[cache_key] = None
            return None
