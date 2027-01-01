"""Reading a price off a product page. The markup is cut from real shops, 2027-01-01."""

import json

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


def test_a_group_of_colours_gives_the_one_on_the_page():
    group = {"@graph": [{"@type": "ProductGroup", "hasVariant": [
        product(offer("729", "PLN", SALOMON + "LC2859100")),
        product(offer("739", "PLN", SALOMON + "LC2535500"))]}]}
    assert prices.pick(page(group), SALOMON + "LC2535500?sizeId=LC2535500019") == "739 PLN"


@pytest.mark.parametrize("offers, said", [
    # mammut, and what woocommerce prints for a product with several sizes
    ({"@type": "AggregateOffer", "lowPrice": 29, "highPrice": 31, "priceCurrency": "EUR"}, "29 EUR"),
    ({"@type": "AggregateOffer", "lowPrice": 9, "offers": [offer("10.5")]}, "10.50 EUR"),
    ({"@type": "Offer", "priceSpecification": [
        {"price": "70", "priceCurrency": "EUR", "priceType": "https://schema.org/ListPrice"},
        {"price": "60.00", "priceCurrency": "EUR"}]}, "60 EUR"),
    # maap: the struck-through price is in the currency of another market
    ({**offer("130.0"), "priceSpecification": {
        "priceType": "https://schema.org/StrikethroughPrice", "price": "165.0",
        "priceCurrency": "GBP"}}, "130 EUR"),
    ({"@type": "Offer", "price": "90"}, "90"),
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


@pytest.mark.parametrize("block", ["{broken", "[" * 100_000, "null", '{"@type": ["Product"], "url": 5}'])
def test_broken_markup_is_no_price(block):
    assert prices.pick(page(block), HERETIC) == ""
    assert prices.pick(page(block, product(offer(5))), HERETIC) == "5 EUR"
