const labels={
 en:'Choose a variant',ar:'اختر نوع المنتج',bn:'একটি ভ্যারিয়েন্ট বেছে নিন',de:'Variante auswählen',es:'Elige una variante',fr:'Choisissez une variante',ht:'Chwazi yon varyant',hi:'एक वेरिएंट चुनें',id:'Pilih varian',it:'Scegli una variante',ja:'バリエーションを選択',ko:'옵션을 선택하세요',pt:'Escolha uma variante',ru:'Выберите вариант',sw:'Chagua aina',th:'เลือกตัวเลือกสินค้า',tr:'Bir varyant seçin',ur:'ایک قسم منتخب کریں',vi:'Chọn một biến thể',zh:'选择商品规格',
};
export function chooseVariantText(locale){return labels[String(locale||'en').split('-')[0]]||labels.en;}
