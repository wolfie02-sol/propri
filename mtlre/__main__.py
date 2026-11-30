"""python -m mtlre [--web] [listings.json ...]  ->  site/index.html (claude.ai artifact) or web/public/index.html (website)"""
import sys
from pathlib import Path

from .site import ROOT, build

web = "--web" in sys.argv
args = [a for a in sys.argv[1:] if a != "--web"]
files = [Path(p) for p in args] or [ROOT / "listings" / "examples.json"]
out = ROOT / "web" / "public" / "index.html" if web else ROOT / "site" / "index.html"
print(build(files, out, ROOT / "data" / "market.sqlite", ROOT / "data" / "boroughs.json", web=web))
