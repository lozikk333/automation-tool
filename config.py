import os
from dotenv import load_dotenv

load_dotenv()

CONFIG = {
    "db_path":           "data/state.db",
    "cache_dir":         "data/cache",
    "nvidia_api_key": os.getenv("OPENROUTER_API_KEY", "") or os.getenv("NVIDIA_API_KEY", ""),
    "openrouter_api_key": os.getenv("OPENROUTER_API_KEY", ""),
    "wordpress_url":     os.getenv("WORDPRESS_URL", ""),
    "wordpress_username": os.getenv("WORDPRESS_USERNAME", ""),
    "wordpress_password": os.getenv("WORDPRESS_APP_PASSWORD", ""),
    "ttapi_api_key":     os.getenv("TTAPI_API_KEY", ""),
}
