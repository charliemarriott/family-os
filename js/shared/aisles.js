// Which part of the shop something is in. Used by the app and the server.

export const AISLES = [
  ['Fruit & veg', /\b(apple|banana|orange|lemon|lime|grape|\w*berr(?:y|ie)|melon|pear|peach|plum|avocado|tomato|potato|onion|garlic|carrot|pepper|broccoli|lettuce|salad|spinach|cucumber|courgette|mushroom|leek|celery|herb|parsley|basil|coriander|ginger|veg|fruit|kale|cabbage|sprout|parsnip|swede|bean)(?:e?s)?\b/i],
  ['Fridge', /\b(milk|cheese|butter|yogh?urt|cream|egg|ham|bacon|sausage|chicken|mince|beef|pork|lamb|fish|salmon|cod|prawn|houmous|hummus|juice|parmesan|cheddar)(?:e?s)?\b/i],
  ['Bakery', /\b(bread|loaf|sourdough|roll|bagel|croissant|wrap|pitta|crumpet|muffin|cake|bun|baguette)(?:e?s)?\b/i],
  ['Cupboard', /\b(pasta|spaghetti|rice|noodle|flour|sugar|oil|vinegar|sauce|ketchup|mayo|stock|tin|tinned|beans|soup|cereal|oats|porridge|jam|honey|peanut|coffee|tea|biscuit|crisps|chocolate|spice|salt|pepper|gravy|lentil|chickpea|tinned tomato|peanut butter|ketchup|cat food|dog food)(?:e?s)?\b/i],
  ['Frozen', /\b(frozen|ice cream|peas|chips|fish fingers|pizza)(?:e?s)?\b/i],
  ['Household', /\b(bin bag|kitchen roll|toilet roll|loo roll|washing|detergent|bleach|cleaner|sponge|foil|cling|battery|batterie|bulb|wrapping|tape|candle|matches|dishwasher|fairy|napp(?:y|ie)|wipe)(?:e?s)?\b/i],
  ['Health', /\b(toothpaste|toothbrush|shampoo|conditioner|soap|deodorant|plaster|paracetamol|ibuprofen|calpol|vitamin|razor|suncream|tissue)(?:e?s)?\b/i],
  ['Drinks', /\b(water|squash|lemonade|cola|coke|wine|beer|gin|prosecco|fizzy)(?:e?s)?\b/i],
];

// The longest match wins, so "loo roll" isn't in the bakery with the rolls.
export function aisleFor(text) {
  let best = ['Other', 0];
  for (const [name, re] of AISLES) {
    const n = text.match(re)?.[1].length || 0;
    if (n > best[1]) best = [name, n];
  }
  return best[0];
}
