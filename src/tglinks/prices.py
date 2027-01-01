"""The price of the product a page is about, from what the page tells to machines.

Plenty of shops name no price in the head and put it into JSON-LD far down the
body. Everything here prefers no answer: a gift without a price has a field for
it, and a gift with a wrong one sends somebody to the shop with too little money.
"""

import json
import logging
import re
from collections.abc import Iterator
from datetime import date
from itertools import islice
from urllib.parse import parse_qsl, urlsplit

from selectolax.parser import HTMLParser

from . import canon

log = logging.getLogger("tglinks")

# three decimals can be a thousand written the german way, so they are left out
NUMBER = re.compile(r"[0-9]{1,9}(?:\.(?:[0-9]{1,2}|[0-9]{4,9}))?")
# marks of a number that is not what one buyer pays for one thing: the
# struck-through price, the price of a kilo, the price of a member
NOT_THE_PRICE = {"priceType", "referenceQuantity", "validForMemberTier"}
# a page with more of them than this is not worth the time it holds the server
MOST_OFFERS, MOST_PRODUCTS, DEEPEST = 2000, 200, 12
# characters: one address, and all the different ones together
LONGEST, MOST_TEXT = 2000, 300_000


def names_variant(*urls: str) -> bool:
    """A link to one size or colour. The head of a shop names the cheapest one instead."""
    return any("variant" in dict(parse_qsl(urlsplit(url).query)) for url in urls)


def _amount(value: object) -> str:
    said = str(value).strip()
    if re.fullmatch(r"[0-9]+,[0-9]{1,2}", said):
        said = said.replace(",", ".")
    elif re.fullmatch(r"[0-9]{1,3}(,[0-9]{3})+\.[0-9]{2}", said):
        said = said.replace(",", "")
    if not NUMBER.fullmatch(said):
        return ""
    said = f"{float(said):.2f}".removesuffix(".00")
    return "" if said == "0" else said


def _offers(node: object, base: str, at: str = "", depth: int = 0) -> Iterator[tuple[str, str, str]]:
    """Address, amount and currency of all offers in a product and in its variants."""
    if depth > DEEPEST:
        return
    if isinstance(node, list):
        for part in node:
            yield from _offers(part, base, at, depth + 1)
    if not isinstance(node, dict):
        return
    if isinstance(node.get("url"), str):
        at = canon.absolute(node["url"], base) or at
    if inner := [node[key] for key in ("offers", "hasVariant") if node.get(key)]:
        # the price around them can be the one of an offer that is over
        yield from _offers(inner, base, at, depth + 1)
        return
    until = re.match(r"\d{4}-\d\d-\d\d", str(node.get("priceValidUntil")))
    if until and until[0] < date.today().isoformat() or "Discontinued" in str(node.get("availability")):
        return
    specs = node.get("priceSpecification")
    for said in (node, *(specs if isinstance(specs, list) else [specs])):
        # a DeliveryChargeSpecification has a price as well
        if (isinstance(said, dict) and not NOT_THE_PRICE & said.keys()
                and "Charge" not in str(said.get("@type"))):
            if amount := _amount(said.get("price") or said.get("lowPrice")):
                yield at, amount, str(said.get("priceCurrency") or node.get("priceCurrency"))
                return


def _products(tree: HTMLParser) -> Iterator[dict]:
    for script in tree.css('script[type="application/ld+json"]'):
        try:
            stack = [json.loads(script.text(), strict=False)]
        except (ValueError, RecursionError):
            continue
        while stack:
            here = stack.pop()
            if isinstance(here, list):
                stack.extend(here)
            elif isinstance(here, dict):
                if "product" in str(here.get("@type", "")).lower():
                    yield here
                else:
                    stack.extend(here.values())


def _money(amounts: set[str], currencies: set[str]) -> str:
    """The lowest amount, when everybody names the same currency."""
    currencies = {one.strip().upper() for one in currencies}
    if len(currencies) != 1 or not re.fullmatch("[A-Z]{3}", currency := currencies.pop()):
        return ""
    return f"{min(amounts, key=float)} {currency}"


def _from_jsonld(tree: HTMLParser, base: str, asked: dict[str, str]) -> str | None:
    """Nothing at all when the page names no offers, an empty price when none is surely ours."""
    def same(url: str) -> bool:
        return not canon.is_bare_root(url) and canon.same_page(url, base)

    ours, unsigned, seen, text = [], {}, 0, 0
    for count, product in enumerate(_products(tree)):
        offers = list(islice(_offers(product, base), MOST_OFFERS + 1))
        seen += len(offers)
        if seen > MOST_OFFERS or count >= MOST_PRODUCTS:
            return ""
        own, name = product.get("url"), product.get("name")
        urls = {at for at, _, _ in offers} | {canon.absolute(own, base) if isinstance(own, str) else ""}
        text += sum(map(len, urls))
        if text > MOST_TEXT or max(map(len, urls)) > LONGEST:
            return ""
        if any(map(same, urls - {""})):
            ours += offers
        elif urls == {""} and offers:
            # two without a name are two different ones
            unsigned.setdefault(name if isinstance(name, str) else len(unsigned), []).extend(offers)
    if not seen:
        return None
    if not ours and len(unsigned) == 1:
        ours, = unsigned.values()

    def fit(url: str) -> int:
        """How much of our address the offer repeats, or -1 when it is about something else."""
        query = dict(parse_qsl(urlsplit(url).query))
        return len(query) if url and same(url) and query.items() <= asked.items() else -1

    # once for each address: thousands of offers can share a long one
    fits = {at: fit(at) for at in {one[0] for one in ours}}
    if "variant" in asked:
        fits = {at: its for at, its in fits.items() if its > 0 and names_variant(at)}
    best = max(fits.values(), default=0)
    ours = [one for one in ours if fits.get(one[0]) == best]
    return _money({one[1] for one in ours}, {one[2] for one in ours})


def _from_microdata(tree: HTMLParser) -> str:
    # a price in pieces is not put together: 129<sup>99</sup> is not 12999
    amounts, currencies = (
        {node.attributes.get("content") or ("" if any(one.tag != "_comment" for one in node.iter())
                                             else node.text(strip=True))
         for node in tree.css(f'[itemprop="{name}"]')} for name in ("price", "priceCurrency"))
    if len(amounts) != 1 or not (amount := _amount(amounts.pop())):
        return ""
    return _money({amount}, currencies)


def pick(html: str, base: str, asked: str = "") -> str:
    """The price of the product at this address, or nothing when the page is not clear.

    `base` is where the redirects ended, `asked` the link before them: it can name
    a variant that the redirect has lost. A hostile page costs the price, never the gift.
    """
    try:
        # a product that is gone redirects to the front page, and the prices there are others
        if not html or canon.is_bare_root(urlsplit(base)._replace(query="").geturl()):
            return ""
        tree = HTMLParser(html)
        query = dict(parse_qsl(urlsplit(base).query) + parse_qsl(urlsplit(asked).query))
        said = _from_jsonld(tree, base, query)
        # microdata does not say which variant it is about
        return _from_microdata(tree) if said is None and "variant" not in query else said or ""
    except Exception:
        log.exception("no price could be read")
        return ""
