"""URL canonicalisation and dedup keys.

Order matters: unwrap redirect params, rfc-normalise, strip trackers, apply
site rules, and only then sort query params.
"""

import re
from urllib.parse import parse_qsl, unquote, urlencode, urljoin, urlsplit, urlunsplit

TRACKING_PREFIXES = ("utm_", "pk_", "mtm_", "ga_", "hsa_", "vero_", "_hs", "pr_rec_", "pr_ref_")

# what an advertisement leaves in the url of a click on it
AD_CLICKS = {
    "gclid", "dclid", "gbraid", "wbraid", "msclkid", "twclid", "fbclid", "yclid", "ysclid",
    "ttclid", "irclickid", "awc", "gad_source", "gad_campaignid", "adset_id", "adgroup_id",
    "tw_adid", "fbadid",
}
# a tracker beside one of those or a utm_ word, and without them the page itself:
# a site of classified ads names its pages this way
AD_IDS = {"ad_id", "campaign_id"}

TRACKING_PARAMS = AD_CLICKS | {
    "igshid", "igsh", "mc_cid", "mc_eid", "_openstat",
    "ref", "ref_src", "ref_url", "referrer", "source", "spm", "scm",
    "aff_platform", "aff_trace_key", "sk", "si", "feature", "share",
    "share_id", "trk", "trkCampaign", "originalSubdomain", "rdt",
    "campaign", "campaignid", "adgroupid", "wickedid", "cid", "srsltid",
    # one per click or per search: a short link lands with a new one every time
    "irgwc", "_pos", "_sid", "_ss", "_psq", "_v", "_kx", "pr_prod_strat", "pr_seq", "tw_source",
}

# params carrying the real destination inside a wrapper url
REDIRECT_PARAMS = ("url", "u", "target", "dest", "destination", "redirect", "q", "to")

CARD_WIDTH = 800  # a card is about 330 px wide, and a dense screen draws two pixels or more for each

DEFAULT_PORTS = {"http": "80", "https": "443"}

_AMAZON_ASIN = re.compile(r"/(?:dp|gp/product|gp/aw/d)/([A-Z0-9]{10})", re.I)
_ALI_ITEM = re.compile(r"/item/(?:[^/]*?)(\d{6,})\.html", re.I)
_GOOGLE_MAPS = re.compile(r"maps\.google\.|google\.[a-z.]+/maps(?:/|$)")
# the front page of one country: /en, /en-pl
_LOCALE_ROOT = re.compile(r"/[a-z]{2}(?:[-_][a-z]{2})?", re.I)
_LONG_ID = re.compile(r"\d{5,}")


def _strip_tracking(pairs: list[tuple[str, str]]) -> list[tuple[str, str]]:
    names = {k.lower() for k, _ in pairs}
    clicked = names & AD_CLICKS or any(name.startswith("utm_") for name in names)
    drop = TRACKING_PARAMS | AD_IDS if clicked else TRACKING_PARAMS
    return [
        (k, v)
        for k, v in pairs
        if k.lower() not in drop
        and not k.lower().startswith(TRACKING_PREFIXES)
    ]


def unwrap(url: str, depth: int = 3) -> str:
    """Pull the real url out of a redirect wrapper, offline."""
    for _ in range(depth):
        parts = urlsplit(url)
        pairs = dict(parse_qsl(parts.query, keep_blank_values=True))
        for key in REDIRECT_PARAMS:
            candidate = pairs.get(key, "")
            if candidate.startswith(("http://", "https://")):
                url = unquote(candidate)
                break
            if candidate.startswith("http%3A") or candidate.startswith("https%3A"):
                url = unquote(candidate)
                break
        else:
            return url
    return url


def site_rules(host: str, path: str, query: str) -> tuple[str, str, str]:
    """Reduce (host, path, query) to whatever actually identifies the resource."""
    if "amazon." in host:
        m = _AMAZON_ASIN.search(path)
        if m:
            return host, f"/dp/{m.group(1).upper()}", ""
    if "aliexpress." in host:
        m = _ALI_ITEM.search(path)
        if m:
            return host, f"/item/{m.group(1)}.html", ""
    if host == "youtu.be":
        vid = path.lstrip("/").split("/")[0]
        if vid:
            return "youtube.com", "/watch", urlencode({"v": vid})
    if host == "youtube.com":
        vid = dict(parse_qsl(query)).get("v")
        if vid:
            return host, "/watch", urlencode({"v": vid})
    return host, path, query


def add_scheme(url: str) -> str:
    """Telegram marks bare hosts as links, and urlsplit reads those as a path.

    Without this, "butkus.org" parses to an empty hostname and the whole entry
    ends up with no domain.
    """
    if re.match(r"^[a-z][a-z0-9+.\-]*:", url, re.I):
        return url
    if url.startswith("//"):
        return f"https:{url}"
    return f"https://{url.lstrip('/')}"


def absolute(src: str | None, base: str) -> str:
    """What a page names in its markup, as an address that can be fetched, or nothing."""
    src = (src or "").strip()
    if not src or src.startswith(("data:", "blob:", "javascript:", "#")):
        return ""
    try:
        full = urljoin(base, src)
        parts = urlsplit(full)
        _ = parts.port   # a broken one raises here and nowhere earlier
    except ValueError:
        return ""
    return full if parts.scheme in ("http", "https") and parts.hostname else ""


def fitted(src: str) -> str:
    """The picture at the size of a card. Shopify makes a smaller one when it is asked to."""
    try:
        parts = urlsplit(src)
    except ValueError:
        return src
    if parts.hostname != "cdn.shopify.com" and "/cdn/shop/" not in parts.path:
        return src
    pairs = parse_qsl(parts.query, keep_blank_values=True)
    width = dict(pairs).get("width", "")
    if re.fullmatch(r"[0-9]{1,3}", width) and 0 < int(width) <= CARD_WIDTH:
        return src
    pairs = [(k, v) for k, v in pairs if k != "width"] + [("width", str(CARD_WIDTH))]
    return parts._replace(query=urlencode(pairs)).geturl()


def normalise(raw: str) -> str:
    """Canonical form of a url. Deterministic, no network.

    Empty for an address with a broken port or bracket. Urls come from pages,
    messages and request bodies, and one bad one must not stop whoever reads it.
    `key` and `domain` are empty for it as well.
    """
    try:
        return _normalise(raw)
    except ValueError:
        return ""


def _normalise(raw: str) -> str:
    url = add_scheme(unwrap(raw.strip()))
    parts = urlsplit(url)

    scheme = (parts.scheme or "https").lower()
    host = parts.hostname or ""
    host = host.lower().rstrip(".")
    if host.startswith("www."):
        host = host[4:]
    if host in {"mobile.twitter.com", "twitter.com"}:
        host = "x.com"
    if host in {"m.youtube.com", "music.youtube.com"}:
        host = "youtube.com"

    host, path, query = site_rules(host, parts.path, parts.query)

    port = parts.port
    netloc = host
    if port and str(port) != DEFAULT_PORTS.get(scheme):
        netloc = f"{host}:{port}"

    path = re.sub(r"/{2,}", "/", path) or "/"
    if len(path) > 1 and path.endswith("/"):
        path = path.rstrip("/")

    given = parse_qsl(query, keep_blank_values=True)
    pairs = _strip_tracking(given)
    if _GOOGLE_MAPS.match(host + path):
        # a campaign id everywhere else, the place itself here
        pairs += [(k, v) for k, v in given if k.lower() == "cid"]
    pairs.sort()

    # fragments are client-side only, except the routes of a spa: #!/a and #/a
    fragment = parts.fragment if parts.fragment.startswith(("!", "/")) else ""
    if fragment == "/":
        fragment = ""

    return urlunsplit((scheme, netloc, path, urlencode(pairs), fragment))


def key(url: str) -> str:
    """Dedup key: normalised url without scheme."""
    parts = urlsplit(normalise(url))
    return urlunsplit(("", parts.netloc, parts.path, parts.query, parts.fragment)).lstrip("/")


def domain(url: str) -> str:
    host = (urlsplit(normalise(url)).hostname or "").lower()
    return host[4:] if host.startswith("www.") else host


def is_bare_root(url: str) -> bool:
    """A resolved url that is just a domain root means the link died.

    Dead affiliate shorteners redirect to the shop homepage rather than
    returning 404, so without this every dead link collapses into one record.
    """
    parts = urlsplit(normalise(url))
    front = parts.path == "/" or _LOCALE_ROOT.fullmatch(parts.path)
    return bool(front) and not parts.query and not parts.fragment


def same_page(one: str, other: str) -> bool:
    """Whether two paths name one thing: by the last piece, or by a long id in it.

    A shop files a product under several shelves, so the pieces before the last
    are free to differ.
    """
    a, b = (
        unquote(urlsplit(normalise(url)).path).rsplit("/", 1)[-1].lower().removesuffix(".html")
        for url in (one, other)
    )
    return a == b or not set(_LONG_ID.findall(a)).isdisjoint(_LONG_ID.findall(b))
