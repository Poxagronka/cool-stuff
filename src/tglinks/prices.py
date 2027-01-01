"""The price of the product a page is about, from what the page tells to machines.

Plenty of shops name no price in the head and put it into JSON-LD far down the
body. Everything here prefers no answer: a gift without a price has a field for
it, and a gift with a wrong one sends somebody to the shop with too little money.
"""

import json
import re
from collections.abc import Iterator
from urllib.parse import parse_qsl, urlsplit

from selectolax.parser import HTMLParser

from . import canon

# three decimals can be a thousand written the german way, so they are left out
NUMBER = re.compile(r"[0-9]{1,9}(?:\.(?:[0-9]{1,2}|[0-9]{4,9}))?")
# marks of a number that is not what one buyer pays for one thing: the
# struck-through price, the price of a kilo, the price of a member
NOT_THE_PRICE = {"priceType", "referenceQuantity", "validForMemberTier"}


def names_variant(url: str) -> bool:
    """A link to one size or colour. The head of a shop names the cheapest one instead."""
    return "variant" in dict(parse_qsl(urlsplit(url).query))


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


def _offers(node: object, base: str, at: str = "") -> list[tuple[str, str, str]]:
    """Address, amount and currency of all offers in a product and in its variants."""
    if isinstance(node, list):
        return [one for part in node for one in _offers(part, base, at)]
    if not isinstance(node, dict):
        return []
    if isinstance(node.get("url"), str):
        at = canon.absolute(node["url"], base) or at
    if inner := _offers([node.get("offers"), node.get("hasVariant")], base, at):
        return inner
    specs = node.get("priceSpecification")
    for said in (node, *(specs if isinstance(specs, list) else [specs])):
        if isinstance(said, dict) and not NOT_THE_PRICE & said.keys():
            if amount := _amount(said.get("price") or said.get("lowPrice")):
                return [(at, amount, str(said.get("priceCurrency") or node.get("priceCurrency") or ""))]
    return []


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


def _from_jsonld(tree: HTMLParser, base: str) -> str:
    def same(url: str) -> bool:
        return not canon.is_bare_root(url) and canon.same_page(url, base)

    ours, unsigned = [], {}
    for product in _products(tree):
        offers = _offers(product, base)
        own = product.get("url")
        urls = {at for at, _, _ in offers} | {canon.absolute(own, base) if isinstance(own, str) else ""}
        if any(map(same, urls - {""})):
            ours += offers
        elif urls == {""} and offers:
            unsigned.setdefault(str(product.get("name")), []).extend(offers)
    if not ours and len(unsigned) == 1:
        ours, = unsigned.values()

    asked = set(parse_qsl(urlsplit(base).query))

    def fit(url: str) -> int:
        """How much of our address the offer repeats, or -1 when it is about something else."""
        query = set(parse_qsl(urlsplit(url).query))
        return len(query) if url and same(url) and query <= asked else -1

    best = max((fit(at) for at, _, _ in ours), default=-1)
    ours = [one for one in ours if fit(one[0]) == best]
    amounts, currencies = {one[1] for one in ours}, {one[2] for one in ours}
    if len(currencies) != 1 or len(amounts) > 1 and best < 1 and names_variant(base):
        return ""
    return f"{min(amounts, key=float)} {currencies.pop()}".strip()


def _from_microdata(tree: HTMLParser) -> str:
    amounts, currencies = (
        {node.attributes.get("content") or node.text(strip=True)
         for node in tree.css(f'[itemprop="{name}"]')} for name in ("price", "priceCurrency"))
    if len(amounts) != 1 or len(currencies) > 1:
        return ""
    amount = _amount(amounts.pop())
    return amount and f"{amount} {''.join(currencies)}".strip()


def pick(html: str, base: str) -> str:
    """The price of the product at this address, or nothing when the page is not clear."""
    # a product that is gone redirects to the front page, and the prices there are others
    if not html or canon.is_bare_root(urlsplit(base)._replace(query="").geturl()):
        return ""
    tree = HTMLParser(html)
    return _from_jsonld(tree, base) or _from_microdata(tree)
