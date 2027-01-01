"""Reading a price off a product page. The markup is cut from real shops, 2027-01-01."""

import json
import time

import pytest

from tglinks import prices

HERETIC = "https://hereticparfum.com/collections/discovery-sets/products/werwulf-discovery-set"
VEGDOG = "https://www.vegdog.de/en/products/green-crunch-en"
SALOMON = "https://www.salomon.com/pl-pl/product/aerotrek-30-lc13262/"


def page(*blocks):
    return "<html><head><title>x</title></head><body>" + "".join(
        f'<script type="application/ld+json">{one if isinstance(one, str) else json.dumps(one)}</script>'
        for one in blocks)


def product(offers, **more):
    return {"@type": "Product", "name": "Lamp", "offers": offers, **more}


def offer(price, currency="EUR", url=None):
    return {"@type": "Offer", "price": price, "priceCurrency": currency, **({"url": url} if url else {})}


def test_the_shop_that_names_its_price_only_in_the_body():
    """Shopify, and no price in any meta tag."""
    assert prices.pick(page("""{
	"@context": "http://schema.org/",
	"@type": "Product",
	"name": "WERWULF DISCOVERY SET",
	"url": "https:\\/\\/hereticparfum.com\\/products\\/werwulf-discovery-set","offers": [{
				"@type" : "Offer","sku": "HR4WULF","availability" : "http://schema.org/InStock",
				"price" : 65.95,
				"priceCurrency" : "EUR",
				"url" : "https:\\/\\/hereticparfum.com\\/products\\/werwulf-discovery-set?variant=41412193222720"
			}
]
}"""), HERETIC) == "65.95 EUR"


@pytest.mark.parametrize("query, said", [
    ("?variant=3", "66.99 EUR"), ("", "11.49 EUR"),
    # a variant the shop does not know any more: nobody can say which price it is
    ("?variant=9", ""),
])
def test_the_variant_in_the_address_has_its_own_price(query, said):
    offers = [offer(p, url=f"{VEGDOG}?variant={n}") for n, p in ((1, 30.99), (2, 11.49), (3, 66.99))]
    assert prices.pick(page(product(offers, url=VEGDOG)), VEGDOG + query) == said
    # the redirect of a shop can lose the variant that was asked for
    assert prices.pick(page(product(offers, url=VEGDOG)), VEGDOG, VEGDOG + query) == said


@pytest.mark.parametrize("offers", [
    {"@type": "AggregateOffer", "lowPrice": 11.49, "highPrice": 128.99, "priceCurrency": "EUR"},
    [offer(11.49, url=VEGDOG + "?variant=1")],
    [offer(11.49, url=VEGDOG + "?variant=1"), offer(11.49, url=VEGDOG + "?variant=2")],
    offer(11.49),
])
def test_a_price_that_does_not_name_the_variant_is_not_its_price(offers):
    micro = '<meta itemprop="price" content="11.49"><meta itemprop="priceCurrency" content="EUR">'
    for blocks in ([product(offers)], [product(offers, url=VEGDOG)], []):
        assert prices.pick(page(*blocks) + micro, VEGDOG + "?variant=3") == ""


def test_a_group_of_colours_gives_the_one_on_the_page():
    group = {"@graph": [{"@type": "ProductGroup", "hasVariant": [
        product(offer("729", "PLN", SALOMON + "LC2859100")),
        product(offer("739", "PLN", SALOMON + "LC2535500"))]}]}
    assert prices.pick(page(group), SALOMON + "LC2535500?sizeId=LC2535500019") == "739 PLN"


@pytest.mark.parametrize("offers, said", [
    # mammut, and what woocommerce prints for a product with several sizes
    ({"@type": "AggregateOffer", "lowPrice": 29, "highPrice": 31, "priceCurrency": "EUR"}, "29 EUR"),
    ({"@type": "AggregateOffer", "lowPrice": 9, "offers": [offer("10.5")]}, "10.50 EUR"),
    ({"@type": "AggregateOffer", "lowPrice": 9, "priceCurrency": "EUR",
      "offers": [{**offer(9), "availability": "https://schema.org/Discontinued"}]}, ""),
    ({"@type": "Offer", "priceSpecification": [
        {"price": "70", "priceCurrency": "EUR", "priceType": "https://schema.org/ListPrice"},
        {"price": "60.00", "priceCurrency": "EUR"}]}, "60 EUR"),
    # maap: the struck-through price is in the currency of another market
    ({**offer("130.0"), "priceSpecification": {
        "priceType": "https://schema.org/StrikethroughPrice", "price": "165.0",
        "priceCurrency": "GBP"}}, "130 EUR"),
    # without a currency it is half a price
    ({"@type": "Offer", "price": "90"}, ""), (offer(5, ["EUR"]), ""), (offer(5, "\ud800"), ""),
    (offer(5, "A" * 300_000), ""),
    ([{**offer(40), "priceValidUntil": "2020-01-01"}, offer(60)], "60 EUR"),
    ({**offer(40), "priceValidUntil": "2020-01-01T00:00:00Z"}, ""),
    # a date in another spelling says nothing we can trust
    ({**offer(40), "priceValidUntil": "01/31/2028"}, "40 EUR"),
    ({**offer(40), "priceValidUntil": 1830000000}, "40 EUR"),
    ([offer(5, "eur "), offer(6)], "5 EUR"),
    ([{**offer(40), "availability": "https://schema.org/Discontinued"}, offer(60)], "60 EUR"),
    ({"@type": "Offer", "priceSpecification": [
        {"@type": "DeliveryChargeSpecification", "price": "4.99", "priceCurrency": "EUR"},
        {"@type": "UnitPriceSpecification", "price": "60", "priceCurrency": "EUR"}]}, "60 EUR"),
    # one offer for each market, and no word about which one is ours
    ([offer(10, "USD"), offer(9, "EUR")], ""),
    (offer("0.00"), ""), (offer("1.299"), ""), (offer("from 5"), ""), (offer(None), ""),
    (offer("1,299.00"), "1299 EUR"), (offer("33,99"), "33.99 EUR"),
    ("call us", ""), ([None, 5, {"@id": "#offer"}], ""),
])
def test_an_offer_is_read_or_left_alone(offers, said):
    assert prices.pick(page(product(offers)), HERETIC) == said


def test_a_neighbour_on_the_page_never_lends_its_price():
    other = product(offer(147.95), url="/products/smudge")
    assert prices.pick(page(other), HERETIC) == ""
    assert prices.pick(page(other, product(offer(65.95))), HERETIC) == "65.95 EUR"
    assert prices.pick(page({**product(offer(1)), "name": "A"}, {**product(offer(2)), "name": "B"}),
                       HERETIC) == ""
    unnamed = [{"@type": "Product", "offers": offer(p)} for p in (99, 5)]
    assert prices.pick(page(*unnamed), HERETIC) == ""
    micro = '<span itemprop="price">12</span><meta itemprop="priceCurrency" content="EUR">'
    assert prices.pick(page(other) + micro, HERETIC) == ""
    related = {"@type": "Product", "name": "Lamp", "isRelatedTo": [product(offer(5))]}
    assert prices.pick(page(related), HERETIC) == ""
    # the shop took the product down and sent us to its front page
    assert prices.pick(page(product(offer(65.95))), "https://hereticparfum.com/?variant=1") == ""


def test_microdata_counts_when_it_names_one_price():
    """Steam."""
    one = '<meta itemprop="price" content="{}"><meta itemprop="priceCurrency" content="PLN">'
    assert prices.pick(one.format("33,99"), HERETIC) == "33.99 PLN"
    assert prices.pick(one.format("33,99") * 2, HERETIC) == "33.99 PLN"
    assert prices.pick(one.format("33,99") + one.format("48,77"), HERETIC) == ""


@pytest.mark.parametrize("text, said", [
    ("299<!-- -->.90", "299.90 PLN"),
    # with its own text only these were 1 and 129, with all of it the last one was 12999
    ("1<span> 299</span>", ""), ("1 <b>299,00</b>", ""), ("129<sup>99</sup>", ""),
    ("129" + " " * 50 + "99", ""),
])
def test_a_price_in_pieces_is_not_put_together(text, said):
    assert prices.pick(f'<span itemprop="price">{text}</span>'
                       '<meta itemprop="priceCurrency" content="PLN">', HERETIC) == said


LONG = "/products/werwulf-discovery-set?" + "a=1&" * 490


@pytest.mark.parametrize("html", [
    '<span itemprop="price">1' * 20_000,
    page(product([offer(5)] * 2000, url=LONG * 20)),
    page(product([offer(5, url=f"{LONG}n={n}") for n in range(2000)])),
    page(product([offer(n + 1, url=f"{HERETIC}?variant={n}") for n in range(60_000)])),
    page([product(offer(5), url=f"/products/p{n}") for n in range(50_000)]),
])
def test_a_huge_page_does_not_hold_the_server(html):
    start = time.perf_counter()
    assert prices.pick(html, HERETIC) == ""
    assert time.perf_counter() - start < 1   # below 0.3 s here, it was up to 69 s


@pytest.mark.parametrize("block", [
    "{broken", "[" * 100_000, "null", '{"@type": ["Product"], "url": 5}',
    '{"@type": "Product", "offers": ' + '{"offers": ' * 900 + "1" + "}" * 901,
    '{"@type": "Product", "offers": ' + "[" * 900 + "]" * 900 + "}",
])
def test_broken_markup_is_no_price(block):
    assert prices.pick(page(block), HERETIC) == ""
    assert prices.pick(page(block, product(offer(5))), HERETIC) == "5 EUR"
