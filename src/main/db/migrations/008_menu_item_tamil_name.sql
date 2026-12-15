-- Adds a Tamil name for each menu item, displayed only on the New Order
-- screen (see billing.js) — not shown in Menu Management, History, or
-- Reports. Backfilled by name rather than id: items that exist as separate
-- rows per meal period (e.g. "Dosai" under both Breakfast and Dinner) always
-- want the identical Tamil text, so matching by name covers every duplicate
-- row in a single UPDATE. New items added later via Menu Management start
-- with name_ta = NULL until a future migration/script sets one.

ALTER TABLE menu_items ADD COLUMN name_ta TEXT;

-- Breakfast
UPDATE menu_items SET name_ta = 'காபி' WHERE name = 'Coffee';
UPDATE menu_items SET name_ta = 'தோசை' WHERE name = 'Dosai';
UPDATE menu_items SET name_ta = 'நெய் ரோஸ்ட்' WHERE name = 'Ghee Roast';
UPDATE menu_items SET name_ta = 'கல் தோசை' WHERE name = 'Kal Dosai';
UPDATE menu_items SET name_ta = 'மசாலா தோசை' WHERE name = 'Masala Dosai';
UPDATE menu_items SET name_ta = 'வெங்காய தோசை' WHERE name = 'Onion Dosai';
UPDATE menu_items SET name_ta = 'வெங்காய போடி தோசை' WHERE name = 'Onion Podi Dosai';
UPDATE menu_items SET name_ta = 'போடி தோசை' WHERE name = 'Podi Dosai';
UPDATE menu_items SET name_ta = 'இடியாப்பம்' WHERE name = 'Idiappam';
UPDATE menu_items SET name_ta = 'இட்லி' WHERE name = 'Idly';
UPDATE menu_items SET name_ta = 'மினி இட்லி சாம்பார்' WHERE name = 'Mini Idly Sambar';
UPDATE menu_items SET name_ta = 'வெங்காய போடி உத்தப்பம்' WHERE name = 'Onion Podi Uthappam';
UPDATE menu_items SET name_ta = 'வெங்காய உத்தப்பம்' WHERE name = 'Onion Uthappam';
UPDATE menu_items SET name_ta = 'சாம்பார் இட்லி' WHERE name = 'Sambar Idly';
UPDATE menu_items SET name_ta = 'தோசை வடை கறி' WHERE name = 'Dosa Vada Curry';
UPDATE menu_items SET name_ta = 'கூடுதல் குருமா' WHERE name = 'Extra Kurma';
UPDATE menu_items SET name_ta = 'கூடுதல் சாம்பார்' WHERE name = 'Extra Sambar';
UPDATE menu_items SET name_ta = 'கிச்சடி' WHERE name = 'Kitchadi';
UPDATE menu_items SET name_ta = 'மெது வடை' WHERE name = 'Medu Vadai';
UPDATE menu_items SET name_ta = 'பொங்கல்' WHERE name = 'Pongal';
UPDATE menu_items SET name_ta = 'பூரி' WHERE name = 'Poori';
UPDATE menu_items SET name_ta = 'வடை கறி' WHERE name = 'Vada Curry';

-- Lunch
UPDATE menu_items SET name_ta = 'பிரியாணி' WHERE name = 'Biriyani';
UPDATE menu_items SET name_ta = 'தயிர் சாதம்' WHERE name = 'Curd Rice';
UPDATE menu_items SET name_ta = 'எலுமிச்சை சாதம்' WHERE name = 'Lemon Rice';
UPDATE menu_items SET name_ta = 'மீல்ஸ்' WHERE name = 'Meals';
UPDATE menu_items SET name_ta = 'சாம்பார் சாதம்' WHERE name = 'Sambar Rice';

-- Dinner (items not already covered above)
UPDATE menu_items SET name_ta = 'பட்டர் தோசை' WHERE name = 'Butter Dosai';
UPDATE menu_items SET name_ta = 'கறிவேப்பிலை தோசை' WHERE name = 'Curry Leaf Dosai';
UPDATE menu_items SET name_ta = 'பூண்டு தோசை' WHERE name = 'Garlic Dosai';
UPDATE menu_items SET name_ta = 'மல்லி தோசை' WHERE name = 'Malli Dosai';
UPDATE menu_items SET name_ta = 'காளான் தோசை' WHERE name = 'Mushroom Dosai';
UPDATE menu_items SET name_ta = 'மைசூர் மசாலா' WHERE name = 'Mysore Masala';
UPDATE menu_items SET name_ta = 'வெங்காய ரவா தோசை' WHERE name = 'Onion Rava Dosa';
UPDATE menu_items SET name_ta = 'வெங்காய ரவா மசாலா' WHERE name = 'Onion Rava Masala';
UPDATE menu_items SET name_ta = 'பாலக் தோசை' WHERE name = 'Palak Dosai';
UPDATE menu_items SET name_ta = 'பன்னீர் தோசை' WHERE name = 'Paneer Dosai';
UPDATE menu_items SET name_ta = 'ரவா தோசை' WHERE name = 'Rava Dosa';
UPDATE menu_items SET name_ta = 'செஸ்வான் தோசை' WHERE name = 'Schezwan Dosai';
UPDATE menu_items SET name_ta = 'பீடா' WHERE name = 'Beeda';
UPDATE menu_items SET name_ta = 'சோள பூரி' WHERE name = 'Chola Poori';
UPDATE menu_items SET name_ta = 'பன்னீர் பட்டர் மசாலா' WHERE name = 'Paneer Butter Masala';
UPDATE menu_items SET name_ta = 'கோபி ஃபிரைடு ரைஸ்' WHERE name = 'Gobi Fried Rice';
UPDATE menu_items SET name_ta = 'மிக்ஸ் வெஜ் ஃபிரைடு ரைஸ்' WHERE name = 'Mix Veg Fried Rice';
UPDATE menu_items SET name_ta = 'காளான் ஃபிரைடு ரைஸ்' WHERE name = 'Mushroom Fried Rice';
UPDATE menu_items SET name_ta = 'பன்னீர் ஃபிரைடு ரைஸ்' WHERE name = 'Paneer Fried Rice';
UPDATE menu_items SET name_ta = 'செஸ்வான் கோபி ரைஸ்' WHERE name = 'Schezwan Gobi Rice';
UPDATE menu_items SET name_ta = 'செஸ்வான் மிக்ஸ் வெஜ் ரைஸ்' WHERE name = 'Schezwan Mix Veg Rice';
UPDATE menu_items SET name_ta = 'செஸ்வான் காளான் ரைஸ்' WHERE name = 'Schezwan Mushroom Rice';
UPDATE menu_items SET name_ta = 'செஸ்வான் பன்னீர் ரைஸ்' WHERE name = 'Schezwan Paneer Rice';
UPDATE menu_items SET name_ta = 'வெஜ் ஃபிரைடு ரைஸ்' WHERE name = 'Veg Fried Rice';
UPDATE menu_items SET name_ta = 'சில்லி இட்லி' WHERE name = 'Chilly Idly';
UPDATE menu_items SET name_ta = 'ஃபிரைடு போடி இட்லி' WHERE name = 'Fried Podi Idly';
UPDATE menu_items SET name_ta = 'தக்காளி வெங்காய உத்தப்பம்' WHERE name = 'Tomato Onion Uthappam';
UPDATE menu_items SET name_ta = 'கோபி நூடுல்ஸ்' WHERE name = 'Gobi Noodles';
UPDATE menu_items SET name_ta = 'மிக்ஸ் வெஜ் நூடுல்ஸ்' WHERE name = 'Mix Veg Noodles';
UPDATE menu_items SET name_ta = 'காளான் நூடுல்ஸ்' WHERE name = 'Mushroom Noodles';
UPDATE menu_items SET name_ta = 'பன்னீர் நூடுல்ஸ்' WHERE name = 'Paneer Noodles';
UPDATE menu_items SET name_ta = 'செஸ்வான் கோபி நூடுல்ஸ்' WHERE name = 'Schezwan Gobi Noodles';
UPDATE menu_items SET name_ta = 'செஸ்வான் மிக்ஸ் வெஜ் நூடுல்ஸ்' WHERE name = 'Schezwan Mix Veg Noodles';
UPDATE menu_items SET name_ta = 'செஸ்வான் காளான் நூடுல்ஸ்' WHERE name = 'Schezwan Mushroom Noodles';
UPDATE menu_items SET name_ta = 'செஸ்வான் பன்னீர் நூடுல்ஸ்' WHERE name = 'Schezwan Paneer Noodles';
UPDATE menu_items SET name_ta = 'வெஜ் நூடுல்ஸ்' WHERE name = 'Veg Noodles';
UPDATE menu_items SET name_ta = 'பன் பரோட்டா' WHERE name = 'Bun Parotta';
UPDATE menu_items SET name_ta = 'சப்பாத்தி' WHERE name = 'Chapathi';
UPDATE menu_items SET name_ta = 'கொத்து சப்பாத்தி' WHERE name = 'Kothu Chapathi';
UPDATE menu_items SET name_ta = 'கொத்து பரோட்டா' WHERE name = 'Kothu Parotta';
UPDATE menu_items SET name_ta = 'காளான் லாப்பா' WHERE name = 'Mushroom Lappa';
UPDATE menu_items SET name_ta = 'பன்னீர் லாப்பா' WHERE name = 'Paneer Lappa';
UPDATE menu_items SET name_ta = 'பரோட்டா' WHERE name = 'Parotta';
UPDATE menu_items SET name_ta = 'வீச்சு பரோட்டா' WHERE name = 'Veechu Parotta';
UPDATE menu_items SET name_ta = 'பேபிகார்ன் மிளகு வறுவல்' WHERE name = 'Babycorn Pepper Fry';
UPDATE menu_items SET name_ta = 'சில்லி சப்பாத்தி' WHERE name = 'Chilli Chapathi';
UPDATE menu_items SET name_ta = 'சில்லி பன்னீர்' WHERE name = 'Chilli Paneer';
UPDATE menu_items SET name_ta = 'சில்லி காளான்' WHERE name = 'Chilly Mushroom';
UPDATE menu_items SET name_ta = 'சில்லி பரோட்டா' WHERE name = 'Chilly Parotta';
UPDATE menu_items SET name_ta = 'கோபி 65' WHERE name = 'Gobi 65';
UPDATE menu_items SET name_ta = 'கோபி மஞ்சூரியன்' WHERE name = 'Gobi Manchurian';
UPDATE menu_items SET name_ta = 'பன்னீர் 65' WHERE name = 'Paneer 65';
