// Which part of the shop something is in. Used by the app and the server.

export const AISLES = [
  ['Fruit & veg', /\b(apple|banana|orange|lemon|lime|grape|berr|melon|pear|peach|plum|avocado|tomato|potato|onion|garlic|carrot|pepper|broccoli|lettuce|salad|spinach|cucumber|courgette|mushroom|leek|celery|herb|parsley|basil|coriander|ginger|veg|fruit|kale|cabbage|sprout|parsnip|swede|beans?)\b/i],
  ['Fridge', /\b(milk|cheese|butter|yog|cream|egg|ham|bacon|sausage|chicken|mince|beef|pork|lamb|fish|salmon|cod|prawn|houmous|hummus|juice|parmesan|cheddar)\b/i],
  ['Bakery', /\b(bread|loaf|sourdough|roll|bagel|croissant|wrap|pitta|crumpet|muffin|cake|bun|baguette)\b/i],
  ['Cupboard', /\b(pasta|spaghetti|rice|noodle|flour|sugar|oil|vinegar|sauce|ketchup|mayo|stock|tin|tinned|beans|soup|cereal|oats|porridge|jam|honey|peanut|coffee|tea|biscuit|crisps|chocolate|spice|salt|pepper|gravy|lentil|chickpea|tomatoes)\b/i],
  ['Frozen', /\b(frozen|ice cream|peas|chips|fish fingers|pizza)\b/i],
  ['Household', /\b(bin bag|kitchen roll|toilet roll|loo roll|washing|detergent|bleach|cleaner|sponge|foil|cling|battery|batteries|bulb|wrapping|tape|candle|matches|dishwasher|fairy)\b/i],
  ['Health', /\b(toothpaste|toothbrush|shampoo|conditioner|soap|deodorant|plaster|paracetamol|ibuprofen|calpol|vitamin|razor|suncream|tissues)\b/i],
  ['Drinks', /\b(water|squash|lemonade|cola|coke|wine|beer|gin|prosecco|fizzy)\b/i],
];

export function aisleFor(text) {
  for (const [name, re] of AISLES) if (re.test(text)) return name;
  return 'Other';
}
