# Automatic scene vocabulary for the default SigLIP 2 model. A label requires
# positive visual evidence, never just a top-N position in a similarity ranking.
# label: (prompt, maximum cosine distance)
SCENES = {
    "Concert": ("live music concert on stage", 0.925),
    "Recital": ("a school recital", 0.89),
    "Birthday": ("birthday party cake candles", 0.94),
    "Christmas": ("a decorated Christmas tree and presents", 0.91),
    "Fireworks": ("fireworks in the night sky", 0.91),
    "Halloween": ("Halloween costumes and trick or treating", 0.895),
    "Wedding": ("a wedding ceremony", 0.91),
    "Graduation": ("school graduation caps and gowns", 0.91),
    "Parade": ("a parade down a street", 0.91),
    "Dancing": ("people dancing", 0.906),
    "Singing": ("a person singing into a microphone", 0.91),
    "Guitar": ("playing a guitar", 0.905),
    "Piano": ("playing the piano", 0.905),
    "Drums": ("playing a drum kit", 0.905),
    "Swimming": ("someone swimming in water", 0.915),
    "Pool": ("swimming pool", 0.91),
    "Bath": ("child playing in a bathtub", 0.91),
    "Beach": ("a sandy beach by the ocean", 0.91),
    "Boat": ("a boat on the water", 0.91),
    "Lake": ("a lakeside view", 0.90),
    "Fishing": ("catching fish with a fishing rod", 0.91),
    "Playground": ("children at an outdoor playground", 0.91),
    "Swing": ("a child on a playground swing", 0.91),
    "Slide": ("a child on a playground slide", 0.91),
    "Trampoline": ("jumping on a trampoline", 0.91),
    "Bicycle": ("riding a bicycle", 0.91),
    "Skateboard": ("riding a skateboard", 0.91),
    "Basketball": ("playing basketball on a court", 0.91),
    "Baseball": ("playing baseball", 0.885),
    "Football": ("an American football game", 0.91),
    "Soccer": ("playing soccer on a field", 0.91),
    "Snow": ("playing outside in the snow", 0.89),
    "Skiing": ("skiing downhill", 0.91),
    "Hiking": ("hiking on a trail in the woods", 0.91),
    "Camping": ("a tent and a campfire at a campsite", 0.91),
    "Sunset": ("a colorful sunset", 0.90),
    "Waterfall": ("a waterfall", 0.91),
    "Mountain": ("a mountain landscape", 0.90),
    "Garden": ("flowers in a garden", 0.90),
    "Dog": ("a pet dog", 0.91),
    "Cat": ("a pet cat", 0.91),
    "Horse": ("a horse", 0.905),
    "Bird": ("a bird", 0.90),
    "Duck": ("ducks in a pond", 0.91),
    "Fish": ("fish swimming underwater", 0.91),
    "Zoo": ("animals at a zoo", 0.91),
    "Baby": ("a baby infant", 0.895),
    "Toddler": ("a toddler playing", 0.895),
    "Toys": ("children playing with toys", 0.9),
    "Doll": ("a doll", 0.90),
    "Blocks": ("building toy blocks", 0.91),
    "Drawing": ("a child drawing with crayons", 0.91),
    "Reading": ("reading a book", 0.91),
    "Kitchen": ("inside a kitchen", 0.90),
    "Cooking": ("cooking food", 0.91),
    "Food": ("a plate of food", 0.91),
    "Cake": ("a cake", 0.91),
    "Pizza": ("pizza", 0.91),
    "Ice cream": ("ice cream", 0.91),
    "Barbecue": ("cooking on a barbecue grill", 0.905),
    "Propane": ("a propane gas tank", 0.90),
    "Restaurant": ("eating a meal at a restaurant", 0.90),
    "Airplane": ("an airplane flying", 0.91),
    "Airport": ("a busy airport terminal", 0.91),
    "Train": ("a train on railroad tracks", 0.91),
    "Truck": ("a truck on the road", 0.90),
    "Car": ("driving a car on the road", 0.90),
    "Roller coaster": ("an amusement park roller coaster", 0.91),
    "Ferris wheel": ("a ferris wheel", 0.91),
    "Aquarium": ("a large aquarium with fish", 0.91),
    "Disney": ("Disney theme park castle", 0.91),
}

def visual_labels(api, owner, filters, eligible):
    """Use the stock viewer scope and the fork's bounded vector search. Never rank on a user query."""
    def search(prompt, distance):
        body = {"filter": filters, "query": prompt, "size": 250, "maxDistance": distance}
        while True:
            page = api.post("search/smart", json=body).raise_for_status().json()["assets"]
            for asset in page["items"]:
                if eligible(asset, owner):
                    yield asset
            cursor = page.get("nextCursor")
            if not cursor:
                return
            if cursor == body.get("cursor"):
                raise ValueError("Repeated scene cursor")
            body["cursor"] = cursor

    # An older server can ignore maxDistance and return every video for every prompt.
    if next(search("a landscape", 0.00001), None):
        raise ValueError("Server does not enforce scene thresholds")
    for label, (prompt, distance) in SCENES.items():
        for asset in search(prompt, distance):
            yield asset, label
