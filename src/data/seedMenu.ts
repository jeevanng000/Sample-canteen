import type { CanteenSettings, DietaryBadge, MenuCategory, MenuItem } from '../utils/canteenLogic';

function makeCategoryDishPhotoUri(
  bgStart: string,
  bgEnd: string,
  accent: string,
  shortLabel: string,
  isVeg: boolean
): string {
  const safeLabel = shortLabel.replace(/[<>&'"]/g, '').slice(0, 14);
  const dotColor = isVeg ? '#16a34a' : '#dc2626';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320" width="320" height="320"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bgStart}"/><stop offset="100%" stop-color="${bgEnd}"/></linearGradient></defs><rect width="320" height="320" rx="36" fill="url(#g)"/><circle cx="160" cy="148" r="102" fill="#000" opacity=".28"/><circle cx="160" cy="140" r="96" fill="#f8fafc" stroke="${accent}" stroke-width="5"/><circle cx="160" cy="140" r="78" fill="${bgStart}" opacity=".14"/><circle cx="160" cy="140" r="56" fill="${accent}" opacity=".28"/><path d="M124 148Q160 100 196 148Q160 176 124 148Z" fill="${accent}"/><circle cx="160" cy="134" r="12" fill="#fffbeb" opacity=".88"/><rect x="242" y="28" width="46" height="46" rx="10" fill="#fff" stroke="${dotColor}" stroke-width="4"/><circle cx="265" cy="51" r="12" fill="${dotColor}"/><text x="160" y="276" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="28" fill="#f8fafc">${safeLabel}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const CATEGORY_ART: Record<
  MenuCategory,
  { bgStart: string; bgEnd: string; accent: string; label: string }
> = {
  Breakfast: { bgStart: '#065f46', bgEnd: '#022c22', accent: '#34d399', label: 'BREAKFAST' },
  Dosa: { bgStart: '#92400e', bgEnd: '#451a03', accent: '#fbbf24', label: 'DOSA' },
  Chinese: { bgStart: '#991b1b', bgEnd: '#450a0a', accent: '#fb923c', label: 'CHINESE' },
  Meals: { bgStart: '#1e40af', bgEnd: '#172554', accent: '#60a5fa', label: 'MEALS' },
  Biryani: { bgStart: '#854d0e', bgEnd: '#422006', accent: '#facc15', label: 'BIRYANI' },
  'Egg Items': { bgStart: '#b45309', bgEnd: '#451a03', accent: '#fde047', label: 'EGG' },
  'South Indian': { bgStart: '#166534', bgEnd: '#052e16', accent: '#4ade80', label: 'CURRY' },
  'Roti Items': { bgStart: '#7c2d12', bgEnd: '#431407', accent: '#fdba74', label: 'ROTI' },
  'Paratha & Chapati': { bgStart: '#713f12', bgEnd: '#3b1d06', accent: '#fcd34d', label: 'PARATHA' },
  'Sandwich & Rolls': { bgStart: '#3730a3', bgEnd: '#1e1b4b', accent: '#a5b4fc', label: 'ROLLS' },
  Chats: { bgStart: '#be123c', bgEnd: '#4c0519', accent: '#fb7185', label: 'CHAATS' },
  Bakery: { bgStart: '#6b21a8', bgEnd: '#2e1065', accent: '#d8b4fe', label: 'BAKERY' },
  'Fresh Juice': { bgStart: '#0f766e', bgEnd: '#042f2e', accent: '#2dd4bf', label: 'JUICE' },
  Beverages: { bgStart: '#451a03', bgEnd: '#1c0a00', accent: '#fbbf24', label: 'DRINKS' },
  'Dosa & Idli': { bgStart: '#92400e', bgEnd: '#451a03', accent: '#fbbf24', label: 'DOSA' },
  'Rice & Meals': { bgStart: '#1e40af', bgEnd: '#172554', accent: '#60a5fa', label: 'MEALS' },
  'Snacks & Vada': { bgStart: '#9a3412', bgEnd: '#431407', accent: '#fb923c', label: 'SNACKS' },
};

const PHOTO_CACHE = new Map<string, string>();
function getCategoryPhoto(category: MenuCategory, isVeg: boolean): string {
  const key = `${category}_${isVeg ? 'v' : 'n'}`;
  const cached = PHOTO_CACHE.get(key);
  if (cached) return cached;
  const art = CATEGORY_ART[category];
  const uri = makeCategoryDishPhotoUri(art.bgStart, art.bgEnd, art.accent, art.label, isVeg);
  PHOTO_CACHE.set(key, uri);
  return uri;
}

type RawSeedDish = [
  id: string,
  name: string,
  price: number,
  category: MenuCategory,
  isVeg: boolean,
  prepTimeMinutes: number,
  description: string,
  dietaryBadge?: DietaryBadge,
  inventoryCount?: number,
];

function makeDish(row: RawSeedDish): MenuItem {
  const [id, name, price, category, isVeg, prepTimeMinutes, description, dietaryBadge, inventoryCount] = row;
  return {
    id,
    name,
    price,
    category,
    isVeg,
    ...(dietaryBadge ? { dietaryBadge } : {}),
    prepTimeMinutes,
    available: true,
    inventoryCount: inventoryCount ?? 30,
    description,
    photo: getCategoryPhoto(category, isVeg),
  };
}

/**
 * Known legacy placeholder menu IDs replaced by the sorted GD Palate menu board.
 * Used when Admin clicks "Sync GD Palate Menu" so custom Admin dishes are preserved.
 */
export const LEGACY_SEED_MENU_IDS = [
  'item_masala_dosa',
  'item_idli_sambar',
  'item_onion_uttapam',
  'item_medu_vada',
  'item_chow_chow_bath',
  'item_veg_biryani',
  'item_chicken_biryani',
  'item_ven_pongal',
  'item_curd_rice',
  'item_mysore_bonda',
  'item_filter_coffee',
  'item_badam_milk',
  'item_idli_chutney',
  'item_steamed_rice_sambar',
  'item_campus_veg_biryani',
  'item_veg_fried_rice',
  'item_veg_hakka_noodles',
  'item_crispy_samosa',
  'item_veg_cheese_sandwich',
  'item_veggie_burger',
  'item_packaged_snacks',
  'item_masala_chai',
  'item_watermelon_juice',
  'item_bottled_soft_drink',
] as const;

export const INITIAL_CANTEEN_SETTINGS: CanteenSettings = {
  isOpen: true,
  openTime: '08:00',
  closeTime: '22:00',
  ordersPerSlot: 4,
  noShowMinutes: 20,
  quietSlotDiscount: 3,
  testMode: true,
  rateLimitWindowMinutes: 60,
  maxOrdersPerWindow: 30,
  merchantName: 'Saptien - Sapthagiri NPS University',
  merchantUpiId: '',
  merchantBranch: 'Sapthagiri NPS University Campus Canteen',
  merchantGstin: '',
  merchantFssai: '',
  merchantPhone: '',
  liveUpiEnabled: false,
  requireUtrOnLiveUpi: true,
};

/**
 * Official GD Palate campus menu transcribed & sorted across 14 categories
 * directly from the canteen menu board. Duplicate Chapati Sagu / Chapati Chicken
 * listings were merged into Paratha & Chapati so search and cart stay clean.
 */
const GD_PALATE_RAW_ITEMS: RawSeedDish[] = [
  // 1. BREAKFAST (15 items)
  ['gd_bf_combo', 'Combo Breakfast (Dosa, Vada, Kara Bath, Kesari Bath, Rice)', 120, 'Breakfast', true, 10, 'Full morning platter with dosa, crisp vada, khara bath, sweet kesari bath, and rice.', 'High Protein', 20],
  ['gd_bf_idli_2', 'Idli (2 Pcs)', 35, 'Breakfast', true, 5, 'Two soft steamed rice-lentil idlis served with hot sambar and coconut chutney.', 'Vegan', 40],
  ['gd_bf_idli_3', 'Idli (3 Pcs)', 55, 'Breakfast', true, 5, 'Three soft steamed rice-lentil idlis served with hot sambar and coconut chutney.', 'Vegan', 35],
  ['gd_bf_2idli_1vada', '2 Idli - 1 Vada', 65, 'Breakfast', true, 6, 'Two fluffy steamed idlis paired with one crispy medu vada, sambar, and chutney.', 'Vegan', 35],
  ['gd_bf_1idli_1vada', '1 Idli - 1 Vada', 50, 'Breakfast', true, 5, 'One steamed idli paired with one golden medu vada, sambar, and chutney.', 'Vegan', 35],
  ['gd_bf_1vada', '1 Vada', 30, 'Breakfast', true, 4, 'Single crispy golden medu vada served with fresh coconut chutney and sambar.', 'Vegan', 40],
  ['gd_bf_shavige_bath', 'Shavige Bath', 55, 'Breakfast', true, 6, 'Tempered vermicelli upma tossed with mustard seeds, curry leaves, veggies, and lemon.', 'Vegan', 25],
  ['gd_bf_puliyogare', 'Puliyogare', 55, 'Breakfast', true, 5, 'Tangy tamarind temple rice roasted with peanuts, sesame, and traditional spices.', 'Spicy', 25],
  ['gd_bf_chapatti_plate', 'Chapatti Plate', 60, 'Breakfast', true, 7, 'Soft whole-wheat chapattis served with homestyle breakfast sagu and chutney.', 'Vegan', 25],
  ['gd_bf_kara_bath', 'Kara Bath', 35, 'Breakfast', true, 5, 'Savory spiced rava upma cooked with fresh vegetables, ghee, and chutney.', 'Spicy', 30],
  ['gd_bf_kesari_bath', 'Kesari Bath', 35, 'Breakfast', true, 4, 'Warm sweet saffron semolina pudding finished with ghee, cashews, and raisins.', 'High Protein', 30],
  ['gd_bf_chow_chow_bath', 'Chow Chow Bath', 70, 'Breakfast', true, 6, 'Classic Bengaluru combo of savory kara bath served beside sweet kesari bath.', 'Spicy', 25],
  ['gd_bf_veg_palav', 'Veg Palav', 55, 'Breakfast', true, 6, 'Fragrant green-masala vegetable rice served with cooling onion raita.', 'Vegan', 30],
  ['gd_bf_poori', 'Poori', 65, 'Breakfast', true, 7, 'Fluffy golden deep-fried pooris served with spiced potato sagu and chutney.', 'Vegan', 30],
  ['gd_bf_avalakki_bath', 'Avalakki Bath', 55, 'Breakfast', true, 5, 'Spiced flattened rice (poha) tempered with peanuts, onions, green chilli, and coconut.', 'Vegan', 25],

  // 2. DOSA (11 items)
  ['gd_dosa_masala', 'Masala Dosa', 65, 'Dosa', true, 8, 'Crispy golden dosa stuffed with spiced potato palya, served with sambar and chutney.', 'Spicy', 30],
  ['gd_dosa_plain', 'Plain Dosa', 60, 'Dosa', true, 6, 'Crisp roasted South Indian crepe served piping hot with chutney and sambar.', 'Vegan', 30],
  ['gd_dosa_set', 'Set Dosa', 65, 'Dosa', true, 7, 'Soft spongy stack of dosas served with vegetable sagu and coconut chutney.', 'Vegan', 30],
  ['gd_dosa_onion', 'Onion Dosa', 75, 'Dosa', true, 8, 'Crisp dosa topped with finely chopped caramelized onions, green chilli, and coriander.', 'Spicy', 25],
  ['gd_dosa_ghee_onion', 'Ghee Onion Dosa', 90, 'Dosa', true, 9, 'Rich pure-ghee roasted dosa finished with crunchy spiced onions and chutney.', 'High Protein', 25],
  ['gd_dosa_ghee_masala', 'Ghee Masala Dosa', 85, 'Dosa', true, 9, 'Crispy dosa roasted in aromatic ghee with seasoned potato masala inside.', 'Spicy', 25],
  ['gd_dosa_ghee_plain', 'Ghee Plain Dosa', 70, 'Dosa', true, 7, 'Thin golden dosa drizzled with pure melted ghee, served with chutney and sambar.', 'High Protein', 25],
  ['gd_dosa_banana', 'Banana Dosa', 80, 'Dosa', true, 8, 'Mildly sweet griddled banana dosa — soft inside and golden on the edges.', 'High Protein', 20],
  ['gd_dosa_tomato', 'Tomato Dosa', 80, 'Dosa', true, 8, 'Tangy spiced tomato-batter dosa topped with onions and herbs.', 'Spicy', 25],
  ['gd_dosa_vegetable', 'Vegetable Dosa', 80, 'Dosa', true, 8, 'Savory dosa loaded with grated carrot, onion, capsicum, and fresh coriander.', 'Vegan', 25],
  ['gd_dosa_open', 'Open Dosa', 80, 'Dosa', true, 8, 'Open-faced golden buttered dosa topped with potato palya and spicy chutney podi.', 'Spicy', 25],

  // 3. CHINESE (33 items)
  ['gd_chi_dry_gobi', 'Dry Gobi', 85, 'Chinese', true, 9, 'Crispy fried cauliflower florets tossed dry with garlic, ginger, and spice seasoning.', 'Spicy', 25],
  ['gd_chi_gobi_manchurian', 'Gobi Manchurian', 105, 'Chinese', true, 10, 'Crunchy cauliflower tossed in classic savory soy-garlic Indo-Chinese Manchurian sauce.', 'Spicy', 25],
  ['gd_chi_babycorn_manchurian', 'Babycorn Manchurian', 125, 'Chinese', true, 10, 'Crisp babycorn tossed in tangy garlic-soy Manchurian glaze with spring onions.', 'Spicy', 20],
  ['gd_chi_mushroom_manchurian', 'Mushroom Manchurian', 125, 'Chinese', true, 10, 'Golden battered mushrooms coated in rich Indo-Chinese Manchurian sauce.', 'Spicy', 20],
  ['gd_chi_paneer_manchurian', 'Paneer Manchurian', 135, 'Chinese', true, 11, 'Soft paneer cubes tossed with bell peppers in zesty garlic-soy Manchurian sauce.', 'High Protein', 20],
  ['gd_chi_babycorn_pepper_dry', 'Babycorn Pepper Dry', 125, 'Chinese', true, 10, 'Crunchy babycorn stir-fried with crushed black pepper, curry leaves, and garlic.', 'Spicy', 20],
  ['gd_chi_paneer_pepper_dry', 'Paneer Pepper Dry', 135, 'Chinese', true, 11, 'Paneer cubes seared with cracked black pepper, onions, and green chillies.', 'High Protein', 20],
  ['gd_chi_mushroom_pepper_dry', 'Mushroom Pepper Dry', 135, 'Chinese', true, 10, 'Juicy button mushrooms tossed with bold crushed pepper and aromatic garlic.', 'Spicy', 20],
  ['gd_chi_gobi_chilly', 'Gobi Chilly', 115, 'Chinese', true, 10, 'Crispy cauliflower tossed in spicy green-chilli, capsicum, and soy sauce.', 'Spicy', 25],
  ['gd_chi_paneer_chilly', 'Paneer Chilly', 135, 'Chinese', true, 11, 'Canteen-favorite chilli paneer with crunchy peppers, onions, and spicy soy glaze.', 'Spicy', 20],
  ['gd_chi_mushroom_chilly', 'Mushroom Chilly', 125, 'Chinese', true, 10, 'Wok-tossed mushrooms in fiery chilli-garlic sauce with bell peppers.', 'Spicy', 20],
  ['gd_chi_babycorn_chilly', 'Babycorn Chilly', 125, 'Chinese', true, 10, 'Golden babycorn strips glazed in spicy Indo-Chinese chilli sauce.', 'Spicy', 20],
  ['gd_chi_chilly_chicken', 'Chilly Chicken', 135, 'Chinese', false, 12, 'Tender crispy chicken pieces tossed with green chillies, garlic, and spicy soy sauce.', 'High Protein', 25],
  ['gd_chi_veg_fried_rice', 'Veg Fried Rice', 105, 'Chinese', true, 8, 'Wok-tossed rice with crunchy veggies, spring onions, and subtle soy-pepper seasoning.', 'Vegan', 30],
  ['gd_chi_chicken_fried_rice', 'Chicken Fried Rice', 135, 'Chinese', false, 10, 'Smoky wok-fried rice loaded with spiced chicken, veggies, and spring onions.', 'High Protein', 25],
  ['gd_chi_egg_fried_rice', 'Egg Fried Rice', 110, 'Chinese', false, 9, 'Fluffy fried rice scrambled with farm eggs, crisp cabbage, carrots, and pepper.', 'High Protein', 25],
  ['gd_chi_mushroom_fried_rice', 'Mushroom Fried Rice', 125, 'Chinese', true, 9, 'Savory fried rice tossed with fresh sliced mushrooms, garlic, and greens.', 'Vegan', 20],
  ['gd_chi_paneer_fried_rice', 'Paneer Fried Rice', 125, 'Chinese', true, 10, 'Protein-rich fried rice with golden paneer cubes and crunchy mixed vegetables.', 'High Protein', 20],
  ['gd_chi_garlic_fried_rice', 'Garlic Fried Rice', 115, 'Chinese', true, 8, 'Aromatic toasted-garlic fried rice with crisp vegetables and spring onions.', 'Vegan', 25],
  ['gd_chi_schezwan_veg_fr', 'Schezwan Veg Fried Rice', 115, 'Chinese', true, 9, 'Spicy red Schezwan-tossed vegetable fried rice with bold chilli-garlic kick.', 'Spicy', 25],
  ['gd_chi_schezwan_chicken_fr', 'Schezwan Chicken Fried Rice', 145, 'Chinese', false, 11, 'Fiery Schezwan fried rice loaded with tender chicken and crunchy peppers.', 'High Protein', 25],
  ['gd_chi_schezwan_paneer_fr', 'Schezwan Paneer Fried Rice', 135, 'Chinese', true, 10, 'Bold Schezwan fried rice tossed with soft paneer cubes and crisp veggies.', 'Spicy', 20],
  ['gd_chi_schezwan_egg_fr', 'Schezwan Egg Fried Rice', 120, 'Chinese', false, 9, 'Spicy Schezwan-glazed fried rice with scrambled eggs and spring onions.', 'High Protein', 25],
  ['gd_chi_veg_noodles', 'Veg Noodles', 105, 'Chinese', true, 8, 'Street-style stir-fried noodles with julienned cabbage, carrots, and soy glaze.', 'Vegan', 30],
  ['gd_chi_egg_noodles', 'Egg Noodles', 110, 'Chinese', false, 9, 'Wok-tossed noodles with scrambled egg, crunchy veggies, and cracked pepper.', 'High Protein', 25],
  ['gd_chi_chicken_noodles', 'Chicken Noodles', 135, 'Chinese', false, 11, 'Loaded Indo-Chinese noodles tossed with spiced chicken and spring onions.', 'High Protein', 25],
  ['gd_chi_mushroom_noodles', 'Mushroom Noodles', 125, 'Chinese', true, 9, 'Savory stir-fried noodles tossed with sautéed button mushrooms and garlic.', 'Vegan', 20],
  ['gd_chi_paneer_noodles', 'Paneer Noodles', 125, 'Chinese', true, 10, 'Hearty Hakka noodles tossed with golden paneer cubes and crisp peppers.', 'High Protein', 20],
  ['gd_chi_schezwan_veg_noodles', 'Schezwan Veg Noodles', 115, 'Chinese', true, 9, 'Fiery Schezwan vegetable noodles packed with bold garlic-chilli heat.', 'Spicy', 25],
  ['gd_chi_schezwan_egg_noodles', 'Schezwan Egg Noodles', 120, 'Chinese', false, 9, 'Spicy Schezwan noodles tossed with scrambled eggs and spring onions.', 'High Protein', 25],
  ['gd_chi_schezwan_chicken_noodles', 'Schezwan Chicken Noodles', 145, 'Chinese', false, 11, 'Bold Schezwan-sauced noodles loaded with tender chicken strips and veggies.', 'High Protein', 25],
  ['gd_chi_schezwan_mushroom_noodles', 'Schezwan Mushroom Noodles', 135, 'Chinese', true, 10, 'Spicy red Schezwan noodles with juicy mushrooms and bell peppers.', 'Spicy', 20],
  ['gd_chi_schezwan_paneer_noodles', 'Schezwan Paneer Noodles', 135, 'Chinese', true, 10, 'Spicy Schezwan noodles tossed with soft paneer cubes and crisp cabbage.', 'Spicy', 20],

  // 4. MEALS (4 items)
  ['gd_meal_south_indian', 'South Indian Meals', 95, 'Meals', true, 8, 'Wholesome full South Indian thali with rice, sambar, rasam, poriyal, curd, and papad.', 'High Protein', 25],
  ['gd_meal_anna_sambar', 'Anna Sambar', 55, 'Meals', true, 5, 'Comforting hot steamed rice served generously with aromatic drumstick sambar.', 'Vegan', 30],
  ['gd_meal_curd_rice', 'Curd Rice', 50, 'Meals', true, 4, 'Chilled creamy tempered curd rice with mustard seeds, curry leaves, and pickle.', 'High Protein', 30],
  ['gd_meal_north_indian', 'North Indian Meal', 120, 'Meals', true, 10, 'Hearty North Indian combo with roti, rich veg curry, dal, jeera rice, and salad.', 'High Protein', 20],

  // 5. BIRYANI (5 items)
  ['gd_bir_chicken', 'Chicken Biryani', 110, 'Biryani', false, 10, 'Fragrant spiced biryani rice slow-cooked with tender chicken, served with raita.', 'High Protein', 25],
  ['gd_bir_egg', 'Egg Biryani', 90, 'Biryani', false, 8, 'Aromatic masala biryani layered with boiled eggs, fried onions, and raita.', 'High Protein', 25],
  ['gd_bir_mushroom', 'Mushroom Biryani', 110, 'Biryani', true, 9, 'Flavorful herb-spiced biryani packed with button mushrooms and cooling raita.', 'Spicy', 20],
  ['gd_bir_veg', 'Veg Biryani', 80, 'Biryani', true, 8, 'Classic spiced vegetable biryani served piping hot with onion-cucumber raita.', 'Spicy', 25],
  ['gd_bir_paneer_pulav', 'Paneer Pulav', 80, 'Biryani', true, 8, 'Mildly spiced fragrant pulao rice studded with golden paneer cubes and veggies.', 'High Protein', 20],

  // 6. EGG ITEMS (4 items)
  ['gd_egg_chilly', 'Egg Chilly', 100, 'Egg Items', false, 9, 'Fried egg bites tossed in spicy chilli-garlic sauce with onions and peppers.', 'High Protein', 25],
  ['gd_egg_manchurian', 'Egg Manchurian', 120, 'Egg Items', false, 10, 'Crispy battered egg pieces glazed in savory soy-garlic Manchurian gravy.', 'High Protein', 20],
  ['gd_egg_roast', 'Egg Roast', 105, 'Egg Items', false, 9, 'Boiled eggs simmered in thick caramelized onion-tomato South Indian roast masala.', 'High Protein', 25],
  ['gd_egg_boiled', 'Boiled Egg', 20, 'Egg Items', false, 2, 'Freshly boiled whole egg lightly dusted with salt and cracked black pepper.', 'High Protein', 40],

  // 7. SOUTH INDIAN (5 unique items; Chapati Sagu & Chapati Chicken deduplicated into Paratha & Chapati)
  ['gd_si_chapati_egg_roast', 'Chapati Egg Roast', 70, 'South Indian', false, 8, 'Soft chapattis served with rich spiced caramelized-onion egg roast.', 'High Protein', 25],
  ['gd_si_poori_veg_kurma', 'Poori Veg Kurma', 60, 'South Indian', true, 7, 'Fluffy golden pooris paired with creamy coconut vegetable kurma.', 'Vegan', 25],
  ['gd_si_chicken_curry', 'Chicken Curry', 140, 'South Indian', false, 12, 'Rich homestyle spiced chicken curry simmered with roasted South Indian spices.', 'High Protein', 20],
  ['gd_si_mushroom_curry', 'Mushroom Curry', 120, 'South Indian', true, 10, 'Savory button mushrooms simmered in aromatic onion-tomato spiced gravy.', 'Spicy', 20],
  ['gd_si_paneer_curry', 'Paneer Curry', 130, 'South Indian', true, 11, 'Soft paneer cubes cooked in velvety mildly spiced tomato-cashew gravy.', 'High Protein', 20],

  // 8. ROTI ITEMS (8 items)
  ['gd_roti_plain', 'Roti', 25, 'Roti Items', true, 4, 'Freshly baked soft whole-wheat flatbread straight from the tawa.', 'Vegan', 40],
  ['gd_roti_tandoori', 'Tandoori Roti', 30, 'Roti Items', true, 5, 'Crisp-edged smoky whole-wheat tandoori flatbread.', 'Vegan', 35],
  ['gd_roti_butter', 'Butter Roti', 35, 'Roti Items', true, 5, 'Warm tandoori roti brushed generously with melted butter.', 'High Protein', 35],
  ['gd_roti_butter_naan', 'Butter Naan', 50, 'Roti Items', true, 6, 'Fluffy hand-stretched naan brushed with rich melted butter.', 'High Protein', 30],
  ['gd_roti_naan', 'Naan', 45, 'Roti Items', true, 5, 'Soft pillowy tandoor-baked flatbread ideal with curries and gravies.', 'High Protein', 30],
  ['gd_roti_channa_masala', 'Roti Channa Masala', 80, 'Roti Items', true, 8, 'Warm rotis served with hearty spiced chickpea channa masala.', 'Vegan', 25],
  ['gd_roti_dal_fry', 'Roti Dal Fry', 80, 'Roti Items', true, 8, 'Fresh rotis paired with tempered garlic-jeera yellow dal fry.', 'High Protein', 25],
  ['gd_roti_chicken', 'Roti Chicken', 90, 'Roti Items', false, 10, 'Soft rotis served with rich homestyle spiced chicken gravy.', 'High Protein', 25],

  // 9. PARATHA & CHAPATI (7 items)
  ['gd_par_single', 'Paratha (1)', 20, 'Paratha & Chapati', true, 4, 'Single flaky golden layered paratha cooked fresh on the griddle.', 'Vegan', 40],
  ['gd_par_chapati_single', 'Chapati (1)', 10, 'Paratha & Chapati', true, 3, 'Single soft whole-wheat chapati — great as an extra add-on.', 'Vegan', 50],
  ['gd_par_veg_kurma', 'Paratha Veg Kurma', 60, 'Paratha & Chapati', true, 7, 'Flaky layered paratha served with fragrant vegetable kurma.', 'Vegan', 25],
  ['gd_par_chicken', 'Paratha Chicken', 90, 'Paratha & Chapati', false, 9, 'Flaky paratha paired with bold spiced South Indian chicken curry.', 'High Protein', 25],
  ['gd_par_chapati_sagu', 'Chapati (2) Sagu', 60, 'Paratha & Chapati', true, 7, 'Two soft chapattis served with mildly spiced mixed-vegetable sagu.', 'Vegan', 30],
  ['gd_par_chapati_chicken', 'Chapati Chicken', 80, 'Paratha & Chapati', false, 9, 'Soft chapattis served with savory spiced chicken masala gravy.', 'High Protein', 25],
  ['gd_par_chapati_mushroom', 'Chapati Mushroom Curry', 80, 'Paratha & Chapati', true, 8, 'Soft chapattis paired with rich aromatic mushroom curry.', 'Spicy', 20],

  // 10. SANDWICH & ROLLS (11 items)
  ['gd_sr_veg_roll', 'Veg Roll', 50, 'Sandwich & Rolls', true, 6, 'Warm paratha wrap stuffed with spiced crunchy veggies and mint chutney.', 'Vegan', 30],
  ['gd_sr_egg_roll', 'Egg Roll', 60, 'Sandwich & Rolls', false, 7, 'Street-style egg-lined wrap filled with spiced onions, sauce, and herbs.', 'High Protein', 30],
  ['gd_sr_paneer_roll', 'Paneer Roll', 70, 'Sandwich & Rolls', true, 7, 'Flaky roll packed with marinated paneer tikka cubes and tangy chutney.', 'High Protein', 25],
  ['gd_sr_mushroom_roll', 'Mushroom Roll', 70, 'Sandwich & Rolls', true, 7, 'Warm wrap filled with pepper-tossed mushrooms, onions, and spicy sauce.', 'Spicy', 25],
  ['gd_sr_chicken_roll', 'Chicken Roll', 80, 'Sandwich & Rolls', false, 8, 'Hearty wrap stuffed with juicy spiced chicken strips and crisp slaw.', 'High Protein', 25],
  ['gd_sr_veg_sandwich', 'Veg Sandwich', 60, 'Sandwich & Rolls', true, 5, 'Grilled sandwich layered with cucumber, tomato, potato, and green chutney.', 'Vegan', 30],
  ['gd_sr_paneer_sandwich', 'Paneer Sandwich', 70, 'Sandwich & Rolls', true, 6, 'Toasted sandwich stuffed with spiced paneer filling and crisp veggies.', 'High Protein', 25],
  ['gd_sr_mushroom_sandwich', 'Mushroom Sandwich', 70, 'Sandwich & Rolls', true, 6, 'Crisp toasted sandwich with savory herb-garlic sautéed mushrooms.', 'Vegan', 25],
  ['gd_sr_chicken_sandwich', 'Chicken Sandwich', 80, 'Sandwich & Rolls', false, 7, 'Filling toasted sandwich packed with seasoned shredded chicken and mayo.', 'High Protein', 25],
  ['gd_sr_sweet_corn_sandwich', 'Sweet Corn Sandwich', 60, 'Sandwich & Rolls', true, 5, 'Crispy grilled sandwich with creamy spiced sweet corn and herbs.', 'High Protein', 25],
  ['gd_sr_extra_cheese', 'Extra Cheese Add On', 10, 'Sandwich & Rolls', true, 1, 'Extra melted cheese slice add-on for any sandwich or roll.', 'High Protein', 50],

  // 11. CHATS (11 items)
  ['gd_chat_samosa', 'Samosa Chaat', 50, 'Chats', true, 5, 'Crushed crispy samosa topped with spiced channa, chutneys, onion, and sev.', 'Spicy', 30],
  ['gd_chat_bhel_puri', 'Bhel Puri', 40, 'Chats', true, 4, 'Crunchy puffed rice tossed with tangy tamarind, mint chutney, onion, and sev.', 'Vegan', 35],
  ['gd_chat_sweet_corn_salad', 'Sweet Corn Salad', 70, 'Chats', true, 4, 'Warm butter-steamed sweet corn tossed with lemon, pepper, and fresh herbs.', 'High Protein', 25],
  ['gd_chat_sprouts_salad', 'Sprouts Salad', 70, 'Chats', true, 4, 'Protein-packed fresh moong sprouts salad with tomato, onion, and lime.', 'Vegan', 25],
  ['gd_chat_channa', 'Channa Chaat', 70, 'Chats', true, 5, 'Tangy spiced chickpea salad tossed with onions, coriander, and chaat masala.', 'Vegan', 25],
  ['gd_chat_peanut', 'Peanut Chaat', 70, 'Chats', true, 4, 'Crunchy roasted peanuts tossed with lemon, green chilli, onion, and spices.', 'Vegan', 25],
  ['gd_chat_pani_puri', 'Pani Puri', 40, 'Chats', true, 4, 'Crisp puris served with chilled spicy mint water and sweet tamarind chutney.', 'Vegan', 35],
  ['gd_chat_papdi', 'Papdi Chaat', 40, 'Chats', true, 4, 'Crisp flour wafers layered with spiced potato, curd, chutneys, and crunchy sev.', 'High Protein', 30],
  ['gd_chat_kachori', 'Kachori Chaat', 60, 'Chats', true, 5, 'Flaky kachori crushed and topped with channa, curd, tangy chutneys, and sev.', 'Spicy', 25],
  ['gd_chat_dahi_puri', 'Dahi Puri', 70, 'Chats', true, 5, 'Crisp puris stuffed with potato, chilled sweet curd, chutneys, and fine sev.', 'High Protein', 25],
  ['gd_chat_boiled_peanut_salad', 'Boiled Peanut Salad', 70, 'Chats', true, 4, 'Wholesome boiled groundnuts tossed with cucumber, tomato, lime, and chaat masala.', 'Vegan', 25],

  // 12. BAKERY (12 items)
  ['gd_bak_veg_puff', 'Veg Puff', 25, 'Bakery', true, 2, 'Flaky golden puff pastry filled with spiced mixed-vegetable masala.', 'Vegan', 40],
  ['gd_bak_egg_puff', 'Egg Puff', 30, 'Bakery', false, 2, 'Crisp layered bakery puff stuffed with seasoned masala boiled egg.', 'High Protein', 35],
  ['gd_bak_chicken_puff', 'Chicken Puff', 35, 'Bakery', false, 2, 'Buttery baked puff pastry filled with savory spiced chicken masala.', 'High Protein', 35],
  ['gd_bak_paneer_puff', 'Paneer Puff', 30, 'Bakery', true, 2, 'Flaky golden puff filled with rich spiced paneer crumble.', 'High Protein', 30],
  ['gd_bak_banana_cake', 'Banana Cake', 20, 'Bakery', true, 2, 'Soft moist homestyle banana sponge cake slice.', 'High Protein', 30],
  ['gd_bak_chocolate_cake', 'Chocolate Cake', 40, 'Bakery', true, 2, 'Rich cocoa sponge cake slice layered with smooth chocolate frosting.', 'High Protein', 25],
  ['gd_bak_black_forest_cake', 'Black Forest Cake', 40, 'Bakery', true, 2, 'Classic chocolate sponge layered with whipped cream and cherry glaze.', 'High Protein', 25],
  ['gd_bak_cream_bun', 'Cream Bun', 20, 'Bakery', true, 1, 'Soft sweet bakery bun generously filled with vanilla butter cream.', 'High Protein', 35],
  ['gd_bak_jam_bun', 'Jam Bun', 20, 'Bakery', true, 1, 'Fresh pillowy bun filled with sweet mixed-fruit jam.', 'Vegan', 35],
  ['gd_bak_aloo_bun', 'Aloo Bun', 20, 'Bakery', true, 2, 'Warm bakery bun stuffed with mildly spiced mashed potato masala.', 'Vegan', 35],
  ['gd_bak_jamun', 'Jamun', 20, 'Bakery', true, 2, 'Soft syrup-soaked golden gulab jamun served warm or chilled.', 'High Protein', 35],
  ['gd_bak_kachori', 'Kachori', 30, 'Bakery', true, 2, 'Crispy golden flaky kachori stuffed with spiced lentil masala.', 'Spicy', 30],

  // 13. FRESH JUICE (7 items)
  ['gd_jui_watermelon', 'Watermelon Juice', 45, 'Fresh Juice', true, 3, 'Fresh-pressed chilled watermelon juice with a hint of mint and salt.', 'Vegan', 30],
  ['gd_jui_pineapple', 'Pineapple Juice', 45, 'Fresh Juice', true, 3, 'Refreshing tangy-sweet chilled pineapple juice blended fresh to order.', 'Vegan', 30],
  ['gd_jui_muskmelon', 'Muskmelon Juice', 45, 'Fresh Juice', true, 3, 'Cool naturally sweet muskmelon cooler pressed fresh.', 'Vegan', 25],
  ['gd_jui_musambi', 'Musambi Juice', 50, 'Fresh Juice', true, 3, 'Fresh sweet lime (musambi) juice packed with natural citrus vitamin C.', 'Vegan', 25],
  ['gd_jui_apple_shake', 'Apple Milk Shake', 60, 'Fresh Juice', true, 4, 'Creamy chilled apple milkshake blended smooth with fresh milk.', 'High Protein', 25],
  ['gd_jui_papaya_shake', 'Papaya Milk Shake', 50, 'Fresh Juice', true, 4, 'Thick smooth ripe papaya milkshake served chilled.', 'High Protein', 25],
  ['gd_jui_lemon', 'Lemon Juice', 30, 'Fresh Juice', true, 2, 'Chilled fresh-squeezed limeade (sweet, salted, or mixed).', 'Vegan', 40],

  // 14. BEVERAGES (8 items)
  ['gd_bev_coffee', 'Coffee', 20, 'Beverages', true, 3, 'Freshly brewed hot campus filter coffee with frothy milk.', 'High Protein', 50],
  ['gd_bev_tea', 'Tea', 20, 'Beverages', true, 3, 'Hot aromatic masala milk tea brewed fresh.', 'High Protein', 50],
  ['gd_bev_boost', 'Boost', 25, 'Beverages', true, 3, 'Hot energy-packed chocolate malt Boost milk drink.', 'High Protein', 40],
  ['gd_bev_badam_milk', 'Badam Milk', 25, 'Beverages', true, 3, 'Warm sweetened almond-flavored milk with cardamom and saffron.', 'High Protein', 40],
  ['gd_bev_horlicks', 'Horlicks', 25, 'Beverages', true, 3, 'Comforting hot classic malted Horlicks milk drink.', 'High Protein', 40],
  ['gd_bev_bournvita', 'Bournvita', 25, 'Beverages', true, 3, 'Warm chocolatey Bournvita milk served steaming hot.', 'High Protein', 40],
  ['gd_bev_hot_chocolate', 'Hot Chocolate', 25, 'Beverages', true, 3, 'Rich creamy hot cocoa drink topped with velvety milk froth.', 'High Protein', 35],
  ['gd_bev_milk', 'Milk', 20, 'Beverages', true, 2, 'Freshly boiled hot plain milk (sweetened on request).', 'High Protein', 40],
];

export const SEED_SOUTH_INDIAN_MENU: MenuItem[] = GD_PALATE_RAW_ITEMS.map(makeDish);
