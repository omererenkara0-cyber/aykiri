// AYKIRI — soru havuzu.

import { EXTRA } from "./questions.extra.js?v=12";
//
// Her soru: { id, q, crowd: [[cevap, kalabalık payı %], ...], rare: [...], aliases?, reject?, rejectHint? }
// "crowd" o soruya verilen cevapların yaklaşık dağılımıdır; ilk satır en popüler cevap.
// "rare" ise bilinen ama az söylenen cevaplardır; payları sırayla düşer (en nadiri en çok metre verir).
// Sürü bu iki listeyi bilir; listede olmayan mantıklı cevap da küçük payla sayılır (bkz. core.js NOVEL_METERS).
// Bu dosya tamamen kurgusal bir kalabalık modelidir; gerçek oyuncu verisi içermez.

const BASE = [
  {
    id: "meyve",
    q: "Bir meyve söyle",
    crowd: [["elma", 26.4], ["muz", 18.2], ["çilek", 9.1], ["karpuz", 7.3], ["portakal", 5.4],
            ["kiraz", 3.8], ["üzüm", 3.1], ["armut", 2.2], ["kivi", 1.4], ["ananas", 1.1]],
    reject: ["domates", "salatalık", "patates"],
    rejectHint: "Sürü bunu sebze sayıyor; tartışmaya girmiyor.",
    rare: ["pitaya", "mango", "avokado", "dut", "incir", "hurma", "böğürtlen", "yaban mersini"],
  },
  {
    id: "sebze",
    q: "Bir sebze söyle",
    crowd: [["domates", 22.5], ["salatalık", 16.8], ["patates", 12.4], ["biber", 8.6], ["soğan", 6.1],
            ["havuç", 5.2], ["patlıcan", 3.9], ["lahana", 2.4], ["kabak", 2.0]],
    reject: ["elma", "muz", "çilek"],
    rejectHint: "Bu meyve sayılıyor, sebze değil.",
    rare: ["kereviz", "balkabağı", "pırasa", "turp", "bamya", "enginar", "brokoli", "pancar"],
  },
  {
    id: "kahvalti",
    q: "Kahvaltıda yenen bir şey söyle",
    crowd: [["yumurta", 24.3], ["peynir", 19.7], ["zeytin", 11.2], ["ekmek", 8.9], ["çay", 7.1],
            ["bal", 3.8], ["sucuk", 3.4], ["simit", 2.6], ["reçel", 1.9]],
    rare: ["omlet", "kaymak", "tahin", "menemen", "börek", "kaşarlı tost"],
  },
  {
    id: "kedi-ismi",
    q: "Bir kedi ismi söyle",
    crowd: [["pamuk", 17.6], ["boncuk", 11.9], ["mırnav", 9.4], ["tekir", 8.2], ["minnoş", 7.5],
            ["şeker", 3.1], ["lokum", 2.4], ["fındık", 1.8]],
    reject: ["kaplan", "aslan", "köpek"],
    rejectHint: "O bir kedi ismi değil.",
    rare: ["fıstık", "zeytin", "duman", "maviş", "pofuduk", "çakıl"],
  },
  {
    id: "kopek-ismi",
    q: "Bir köpek ismi söyle",
    crowd: [["karabaş", 14.2], ["jack", 8.6], ["max", 7.9], ["çomar", 6.8], ["boncuk", 5.9],
            ["pamuk", 4.7], ["rex", 3.6], ["dost", 2.8]],
    reject: ["miyav", "kedi"],
    rejectHint: "Kediler bu soruya alınmıyor.",
    rare: ["badem", "gofret", "şans", "duman", "fıstık"],
  },
  {
    id: "cocukluk-oyunu",
    q: "Çocukken oynanan bir oyun söyle",
    crowd: [["saklambaç", 23.8], ["körebe", 12.1], ["istop", 9.8], ["birdirbir", 7.2], ["yakan top", 5.6],
            ["seksek", 5.1], ["mendil kapmaca", 3.8], ["misket", 3.3]],
    aliases: { "saklanbaç": "saklambaç", "saklambac": "saklambaç" },
    rare: ["uzun eşek", "çelik çomak", "beş taş", "kutu kutu pense", "ip atlama"],
  },
  {
    id: "bahane",
    q: "Geç kalınca söylenen bir bahane söyle",
    crowd: [["trafik", 25.7], ["alarm çalmadı", 12.9], ["otobüsü kaçırdım", 11.3], ["uyuyakalmışım", 9.6],
            ["yolda kaldım", 5.2], ["işim uzadı", 4.4], ["hasta oldum", 3.6]],
    rare: ["benzin bitti", "lastik patladı", "telefon şarjı bitti", "anahtar içeride kaldı", "köpek kaçtı"],
  },
  {
    id: "kotu-koku",
    q: "Kötü kokan bir şey söyle",
    crowd: [["çorap", 18.9], ["çöp", 13.7], ["lağım", 8.4], ["soğan", 6.2], ["ter", 5.3],
            ["balık", 4.2], ["yumurta", 3.1]],
    rare: ["ayak", "küflü peynir", "kükürt", "boya", "çamur"],
  },
  {
    id: "hayvan-sesi",
    q: "Bir hayvan sesi söyle",
    crowd: [["hav hav", 21.6], ["miyav", 19.8], ["me", 9.3], ["mö", 6.4], ["vak vak", 5.1],
            ["gıdak", 3.2], ["cik cik", 2.6]],
    aliases: { "havhav": "hav hav", "miyaav": "miyav" },
    rare: ["vırak", "gak gak", "piyo piyo", "hor hor", "hırlama"],
  },
  {
    id: "kart-oyunu",
    q: "Bir kart oyunu söyle",
    crowd: [["okey", 17.9], ["iskambil", 12.3], ["papaz kaçtı", 9.7], ["uno", 8.8], ["batak", 7.4],
            ["pişti", 6.2], ["elli bir", 4.1], ["poker", 3.0]],
    aliases: { "51": "elli bir", "papaz kacti": "papaz kaçtı" },
    rare: ["briç", "solitaire", "yirmi bir", "blöf"],
  },
  {
    id: "ugur",
    q: "Uğur getirdiğine inanılan bir şey söyle",
    crowd: [["nazar boncuğu", 20.4], ["dört yapraklı yonca", 11.6], ["at nalı", 8.8], ["kurşun dökme", 6.3],
            ["kaplumbağa", 4.9], ["tahtaya vurmak", 4.1]],
    rare: ["üzerlik otu", "sarımsak", "mavi boncuk", "tuz", "ekmek"],
  },
  {
    id: "renk",
    q: "Bir renk söyle",
    crowd: [["kırmızı", 20.8], ["mavi", 19.4], ["yeşil", 12.6], ["siyah", 9.1], ["beyaz", 8.4],
            ["sarı", 7.2], ["mor", 3.4], ["pembe", 3.1]],
    rare: ["turkuaz", "lacivert", "bordo", "haki", "eflatun", "gri"],
  },
  {
    id: "sehir",
    q: "Bir şehir söyle",
    crowd: [["istanbul", 31.8], ["ankara", 14.2], ["izmir", 11.9], ["bursa", 5.4], ["antalya", 3.8],
            ["adana", 2.4], ["konya", 1.9]],
    aliases: { "istanbul": "istanbul" },
    reject: ["türkiye", "almanya", "fransa"],
    rejectHint: "Bu bir ülke; şehir soruluyor.",
    rare: ["hatay", "gaziantep", "kayseri", "samsun", "erzurum", "mardin"],
  },
  {
    id: "ulke",
    q: "Bir ülke söyle",
    crowd: [["almanya", 14.6], ["fransa", 9.8], ["abd", 8.4], ["italya", 7.1], ["türkiye", 6.2],
            ["japonya", 5.4], ["rusya", 4.1], ["ingiltere", 3.2]],
    aliases: { "amerika": "abd", "usa": "abd", "birleşik devletler": "abd" },
    rare: ["kanada", "brezilya", "hindistan", "çin", "meksika", "mısır"],
  },
  {
    id: "futbol-takimi",
    q: "Bir futbol takımı söyle",
    crowd: [["galatasaray", 21.9], ["fenerbahçe", 20.3], ["beşiktaş", 13.6], ["trabzonspor", 5.8],
            ["real madrid", 3.4], ["barcelona", 3.1]],
    reject: ["futbolcu", "messi"],
    rejectHint: "Bu bir takım değil.",
    rare: ["manchester united", "liverpool", "bayern münih", "juventus", "psg", "ajax"],
  },
  {
    id: "super-kahraman",
    q: "Bir süper kahraman söyle",
    crowd: [["süpermen", 22.4], ["batman", 19.8], ["örümcek adam", 14.2], ["demir adam", 7.6], ["wonder woman", 2.9]],
    aliases: { "superman": "süpermen", "spiderman": "örümcek adam", "spider man": "örümcek adam",
               "iron man": "demir adam", "ironman": "demir adam" },
    rare: ["hulk", "thor", "kaptan amerika", "wolverine", "flash", "aquaman"],
  },
  {
    id: "cizgi-karakter",
    q: "Bir çizgi film karakteri söyle",
    crowd: [["mickey mouse", 13.8], ["spongebob", 11.6], ["keloğlan", 10.2], ["tom", 7.4], ["pepee", 5.1],
            ["şirinler", 4.3], ["nasreddin hoca", 2.6]],
    aliases: { "miki mouse": "mickey mouse", "mickey": "mickey mouse", "sünger bob": "spongebob" },
    rare: ["bugs bunny", "scooby doo", "pikachu", "donald duck", "tweety", "garfield"],
  },
  {
    id: "masal",
    q: "Bir masal söyle",
    crowd: [["kırmızı başlıklı kız", 15.2], ["pamuk prenses", 12.4], ["külkedisi", 11.3],
            ["hansel ve gratel", 4.2], ["uyuyan güzel", 4.0], ["keloğlan", 3.8]],
    aliases: { "kirmizi baslikli kiz": "kırmızı başlıklı kız", "pamuk prenses ve yedi cüceler": "pamuk prenses" },
    rare: ["raponzel", "çirkin ördek yavrusu", "kurşun asker", "karlar kraliçesi", "alice harikalar diyarında", "pinokyo"],
  },
  {
    id: "tatli",
    q: "Bir tatlı söyle",
    crowd: [["baklava", 22.6], ["sütlaç", 11.4], ["dondurma", 9.2], ["kek", 8.1], ["künefe", 4.3],
            ["tiramisu", 3.9], ["profiterol", 2.8]],
    rare: ["revani", "kazandibi", "trileçe", "aşure", "şekerpare", "lokma"],
  },
  {
    id: "icecek",
    q: "Bir içecek söyle",
    crowd: [["su", 24.3], ["çay", 22.8], ["kahve", 12.1], ["kola", 8.3], ["ayran", 5.9],
            ["meyve suyu", 4.2], ["soda", 2.4]],
    rare: ["limonata", "şalgam", "smoothie", "enerji içeceği", "bitki çayı", "maden suyu"],
  },
  {
    id: "yemek",
    q: "Bir yemek söyle",
    crowd: [["makarna", 18.2], ["pilav", 15.4], ["döner", 11.8], ["çorba", 8.2], ["kuru fasulye", 6.9],
            ["mantı", 6.1], ["pizza", 4.3]],
    rare: ["karnıyarık", "imam bayıldı", "menemen", "içli köfte", "lahmacun", "adana kebap"],
  },
  {
    id: "kis-giysisi",
    q: "Kışın giyilen bir şey söyle",
    crowd: [["atkı", 20.1], ["bere", 18.4], ["mont", 13.7], ["eldiven", 9.8], ["kazak", 5.2], ["bot", 3.4]],
    rare: ["palto", "hırka", "yelek", "kaşkol", "kar tulumu"],
  },
  {
    id: "muzik-aleti",
    q: "Bir müzik aleti söyle",
    crowd: [["gitar", 24.7], ["piyano", 13.8], ["keman", 8.2], ["bağlama", 6.4], ["bateri", 5.1], ["flüt", 3.2]],
    rare: ["saz", "ud", "kanun", "klarnet", "saksafon", "trompet"],
  },
  {
    id: "telefon-markasi",
    q: "Bir telefon markası söyle",
    crowd: [["iphone", 24.9], ["samsung", 21.8], ["xiaomi", 8.4], ["huawei", 4.1], ["nokia", 2.9]],
    aliases: { "apple": "iphone" },
    reject: ["android"],
    rejectHint: "Android bir işletim sistemi, marka değil.",
    rare: ["oneplus", "oppo", "realme", "sony", "motorola", "google pixel"],
  },
  {
    id: "bocek",
    q: "Bir böcek söyle",
    crowd: [["karınca", 19.6], ["sinek", 15.8], ["arı", 12.4], ["örümcek", 8.9], ["hamamböceği", 5.2], ["kelebek", 4.1]],
    rare: ["çekirge", "cırcır böceği", "uğur böceği", "yusufçuk", "akrep", "mayıs böceği"],
  },
  {
    id: "deniz-canlisi",
    q: "Denizde yaşayan bir canlı söyle",
    crowd: [["balık", 21.4], ["yunus", 9.6], ["ahtapot", 7.8], ["köpekbalığı", 6.4], ["midye", 4.2],
            ["balina", 3.8], ["yengeç", 3.1]],
    rare: ["denizanası", "deniz yıldızı", "kalamar", "karides", "sardalya", "mercan"],
  },
  {
    id: "giyim-markasi",
    q: "Bir giyim markası söyle",
    crowd: [["nike", 19.8], ["adidas", 17.6], ["puma", 6.2], ["lc waikiki", 5.4], ["zara", 4.3], ["mavi", 2.9]],
    aliases: { "lcw": "lc waikiki" },
    rare: ["bershka", "h&m", "pull&bear", "mango", "colins", "koton"],
  },
  {
    id: "dizi",
    q: "Bir dizi söyle",
    crowd: [["game of thrones", 9.8], ["breaking bad", 6.4], ["friends", 5.8], ["kurtlar vadisi", 5.1],
            ["muhteşem yüzyıl", 4.6], ["lost", 3.4], ["diriliş ertuğrul", 3.0]],
    aliases: { "got": "game of thrones", "taht oyunları": "game of thrones", "breaking bed": "breaking bad" },
    rare: ["sherlock", "dark", "the office", "squid game", "çukur", "yasak elma"],
  },
  {
    id: "meslek",
    q: "Bir meslek söyle",
    crowd: [["öğretmen", 19.8], ["doktor", 18.2], ["mühendis", 11.4], ["avukat", 7.2], ["polis", 6.4],
            ["hemşire", 5.1], ["berber", 3.2]],
    rare: ["aşçı", "pilot", "veteriner", "eczacı", "mimar", "itfaiyeci"],
  },
  {
    id: "ulasim",
    q: "Bir ulaşım aracı söyle",
    crowd: [["araba", 24.2], ["otobüs", 14.8], ["uçak", 11.2], ["bisiklet", 8.6], ["tren", 6.4], ["motosiklet", 4.1]],
    rare: ["tramvay", "metro", "gemi", "kamyon", "helikopter", "scooter"],
  },
  {
    id: "hayvan",
    q: "Bir hayvan söyle",
    crowd: [["kedi", 20.8], ["köpek", 19.6], ["aslan", 9.4], ["kuş", 7.8], ["at", 6.2], ["fil", 3.9], ["balık", 3.2]],
    rare: ["zürafa", "penguen", "kanguru", "tilki", "kurt", "kaplumbağa"],
  },
  {
    id: "spor",
    q: "Bir spor dalı söyle",
    crowd: [["futbol", 29.6], ["basketbol", 18.4], ["voleybol", 9.2], ["tenis", 6.1], ["yüzme", 5.4], ["boks", 3.2]],
    rare: ["hentbol", "güreş", "kayak", "buz pateni", "eskrim", "okçuluk"],
  },
  {
    id: "okul-esyasi",
    q: "Bir okul eşyası söyle",
    crowd: [["kalem", 21.4], ["defter", 16.8], ["silgi", 9.4], ["çanta", 7.2], ["kitap", 6.8], ["cetvel", 3.6]],
    rare: ["pergel", "iletki", "kalemtıraş", "sözlük", "fosforlu kalem", "ataç"],
  },
  {
    id: "cicek",
    q: "Bir çiçek söyle",
    crowd: [["gül", 24.8], ["papatya", 12.4], ["lale", 9.8], ["karanfil", 6.2], ["menekşe", 4.1], ["orkide", 3.6]],
    rare: ["sümbül", "zambak", "gelincik", "yasemin", "begonya", "ayçiçeği"],
  },
  {
    id: "bilgisayar-oyunu",
    q: "Bir bilgisayar oyunu söyle",
    crowd: [["minecraft", 14.2], ["gta", 12.8], ["counter strike", 7.4], ["fortnite", 6.1], ["lol", 5.8],
            ["pubg", 4.9], ["fifa", 3.6]],
    aliases: { "csgo": "counter strike", "cs": "counter strike", "league of legends": "lol" },
    rare: ["valheim", "among us", "rocket league", "the sims", "skyrim", "witcher"],
  },
  {
    id: "muzik-turu",
    q: "Bir müzik türü söyle",
    crowd: [["pop", 20.4], ["rock", 16.8], ["rap", 14.2], ["klasik", 8.4], ["arabesk", 6.2], ["jazz", 3.4]],
    rare: ["country", "metal", "blues", "reggae", "indie", "elektronik"],
  },
  {
    id: "tatil-yeri",
    q: "Bir tatil yeri söyle",
    crowd: [["antalya", 18.4], ["bodrum", 14.2], ["kapadokya", 7.2], ["paris", 5.4], ["bali", 4.1], ["maldivler", 3.6]],
    reject: ["otobüs", "uçak"],
    rejectHint: "Bu bir ulaşım aracı, tatil yeri değil.",
    rare: ["kaş", "fethiye", "marmaris", "girit", "roma", "tokyo"],
  },
  {
    id: "ev-esyasi",
    q: "Bir ev eşyası söyle",
    crowd: [["koltuk", 16.8], ["masa", 14.2], ["buzdolabı", 11.4], ["yatak", 9.8], ["sandalye", 7.2], ["televizyon", 6.4]],
    rare: ["sehpa", "gardırop", "bulaşık makinesi", "halı", "avize", "komodin"],
  },
  {
    id: "korku-filmi",
    q: "Bir korku filmi söyle",
    crowd: [["halka", 7.4], ["çığlık", 6.2], ["the conjuring", 5.8], ["annabelle", 4.9], ["elm sokağı", 4.2], ["şeytan", 3.1]],
    aliases: { "the ring": "halka", "ring": "halka" },
    rare: ["saw", "it", "the shining", "hereditary", "sinister", "candyman"],
  },
  {
    id: "hava-durumu",
    q: "Bir hava durumu söyle",
    crowd: [["güneşli", 21.4], ["yağmurlu", 18.6], ["karlı", 9.8], ["bulutlu", 7.2], ["rüzgarlı", 5.4], ["sisli", 3.2]],
    rare: ["dolu", "fırtına", "çisenti", "puslu", "sıcak", "soğuk"],
  },
  {
    id: "mevsim",
    q: "Bir mevsim söyle",
    crowd: [["yaz", 27.4], ["kış", 26.1], ["ilkbahar", 12.4], ["sonbahar", 11.8]],
    aliases: { "güz": "sonbahar", "bahar": "ilkbahar" },
  },
  {
    id: "hafta-gunu",
    q: "Bir hafta günü söyle",
    crowd: [["pazartesi", 24.8], ["cuma", 18.4], ["cumartesi", 15.2], ["pazar", 12.6], ["salı", 5.4], ["perşembe", 4.2]],
    rare: ["çarşamba"],
  },
  {
    id: "para-birimi",
    q: "Bir para birimi söyle",
    crowd: [["dolar", 26.4], ["euro", 22.8], ["tl", 12.4], ["sterlin", 5.2], ["yen", 2.8]],
    aliases: { "türk lirası": "tl", "lira": "tl", "usd": "dolar", "eur": "euro" },
    reject: ["altın", "bitcoin"],
    rejectHint: "Bu bir para birimi değil.",
    rare: ["frank", "ruble", "yuan", "riyal", "rupiah", "won"],
  },
  {
    id: "universite-bolumu",
    q: "Bir üniversite bölümü söyle",
    crowd: [["tıp", 14.2], ["hukuk", 12.4], ["mühendislik", 10.8], ["psikoloji", 6.4], ["mimarlık", 5.2], ["işletme", 4.6]],
    rare: ["veterinerlik", "eczacılık", "diş hekimliği", "öğretmenlik", "endüstri mühendisliği", "gastronomi"],
  },
  {
    id: "sosyal-medya",
    q: "Bir sosyal medya uygulaması söyle",
    crowd: [["instagram", 28.4], ["tiktok", 19.2], ["whatsapp", 14.6], ["youtube", 11.4], ["twitter", 6.2], ["snapchat", 3.1]],
    aliases: { "insta": "instagram", "wp": "whatsapp" },
    rare: ["linkedin", "telegram", "pinterest", "reddit", "discord", "bereal"],
  },
  {
    id: "fast-food",
    q: "Bir fast food söyle",
    crowd: [["hamburger", 22.4], ["pizza", 18.6], ["döner", 12.8], ["patates kızartması", 9.4], ["tavuk", 5.2], ["tost", 3.4]],
    aliases: { "burger": "hamburger" },
    rare: ["nugget", "wrap", "lahmacun", "sandviç", "kumpir", "çiğ köfte"],
  },
  {
    id: "baharat",
    q: "Bir baharat söyle",
    crowd: [["karabiber", 17.8], ["kimyon", 11.2], ["pul biber", 10.4], ["kekik", 8.6], ["nane", 6.2], ["tarçın", 5.4], ["sumak", 3.8]],
    rare: ["zerdeçal", "safran", "kişniş", "rezene", "yenibahar", "susam"],
  },
  {
    id: "hastalik",
    q: "Bir hastalık söyle",
    crowd: [["grip", 24.6], ["soğuk algınlığı", 12.4], ["nezle", 11.8], ["covid", 8.2], ["baş ağrısı", 5.4], ["kızamık", 2.8]],
    aliases: { "korona": "covid", "koronavirüs": "covid" },
    rare: ["astım", "diyabet", "alerji", "bronşit", "sinüzit", "anjin"],
  },
  {
    id: "oyuncak",
    q: "Bir oyuncak söyle",
    crowd: [["bebek", 14.6], ["araba", 12.8], ["lego", 10.4], ["top", 9.6], ["puzzle", 5.2], ["uçurtma", 4.8]],
    rare: ["peluş", "dron", "robot", "misket", "bilye"],
  },
  {
    id: "kiyafet",
    q: "Bir kıyafet söyle",
    crowd: [["tişört", 18.6], ["pantolon", 16.4], ["gömlek", 12.8], ["elbise", 9.2], ["etek", 5.4], ["ceket", 4.6]],
    rare: ["şort", "yelek", "sweatshirt", "tayt", "kaban", "salopet"],
  },
  {
    id: "meyve-suyu",
    q: "Bir meyve suyu söyle",
    crowd: [["portakal", 24.8], ["vişne", 12.4], ["elma", 11.8], ["nar", 8.6], ["şeftali", 6.4], ["kayısı", 4.2]],
    rare: ["havuç", "üzüm", "ananas", "karpuz", "mandalina"],
  },
  {
    id: "bayram",
    q: "Bir bayram söyle",
    crowd: [["ramazan bayramı", 22.4], ["kurban bayramı", 21.8], ["23 nisan", 8.4], ["29 ekim", 6.2], ["yılbaşı", 5.4]],
    aliases: { "şeker bayramı": "ramazan bayramı", "ramazan": "ramazan bayramı" },
    rare: ["anneler günü", "babalar günü", "zafer bayramı", "19 mayıs", "30 ağustos", "cumhuriyet bayramı"],
  },
  {
    id: "kahve",
    q: "Bir kahve türü söyle",
    crowd: [["türk kahvesi", 18.4], ["latte", 12.8], ["espresso", 11.6], ["filtre kahve", 8.4], ["americano", 5.2], ["mocha", 3.4]],
    aliases: { "türk kahve": "türk kahvesi" },
    rare: ["makchiato", "flat white", "cold brew", "menengiç", "cortado"],
  },
  {
    id: "corba",
    q: "Bir çorba söyle",
    crowd: [["mercimek", 22.4], ["ezogelin", 12.6], ["tarhana", 10.8], ["tavuk suyu", 7.4], ["işkembe", 5.2], ["domates", 4.6]],
    rare: ["kereviz", "yoğurt", "balkabağı", "şehriye", "yayla"],
  },
  {
    id: "efsanevi-yaratik",
    q: "Bir efsanevi yaratık söyle",
    crowd: [["ejderha", 21.4], ["tek boynuzlu at", 12.8], ["cin", 9.4], ["deniz kızı", 8.6], ["vampir", 7.2], ["kurt adam", 5.4]],
    rare: ["golem", "kraken", "pegasus", "siren", "minotor", "grifon"],
  },
  {
    id: "supermarket",
    q: "Bir süpermarket zinciri söyle",
    crowd: [["migros", 18.4], ["bim", 17.6], ["a101", 16.8], ["şok", 8.4], ["carrefour", 5.2], ["macrocenter", 2.4]],
    rare: ["metro", "hakmar", "kipa", "happy center", "tarım kredi"],
  },
];

// İki banka tek havuza birleşir: 56 temel soru + 144 ek soru = 200.
export const POOL = [...BASE, ...EXTRA];

export const QUESTIONS_PER_GAME = 5;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(list, rnd) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Tur başına sorular: her turda karışık, aynı tur içinde tekrar yok. */
export function randomQuestions(pool = POOL, n = QUESTIONS_PER_GAME) {
  return shuffled(pool, mulberry32(Math.floor(Math.random() * 2 ** 31))).slice(0, n);
}
