import "server-only";
import { getListings } from "./guesty";

/**
 * Listing URLs used to carry the id of the previous booking system (/reservas/415609); they now
 * carry the WC number (/reservas/388). Search engines, shared links and the old booking hostname
 * (see next.config.ts) still point at the old ids, so the listing page sends them to the same
 * property permanently instead of answering 404.
 *
 * The old system is gone, so an old id is matched by what was public about it: the title the site
 * showed for it. A redirect only happens when exactly one published listing has that title and no
 * other old id shares it; anything ambiguous stays a 404 rather than risk sending a guest to the
 * wrong property. Add the pair to LEGACY_CODES to settle those by hand.
 *
 * An old id whose property is no longer published goes to the search page instead of a 404.
 */

/** Old id → WC number, set by hand. Wins over the title match. */
const LEGACY_CODES: Record<number, number> = {
  // The two "Oscar Freire: Heated Pool, Gym, Sauna" studios share a title; told apart by their descriptions (17/12/2026).
  351452: 508,
  352415: 541,
};

/** Old id → title on the site on 2026-12-15, the day before the switch (all 68 listings in the sitemap). */
const LEGACY_TITLES: Record<number, string> = {
  255628: "Elegância nos Jardins: Passos da Paulista",
  256738: "Tijucopava: Casa com Vista Mar e Praia",
  256740: "Dream Triplex: Jacuzzi & Private Rogue Gym",
  256748: "Refúgio no Itaim Bibi: Iluminado e Amplo",
  256757: "Float Faria Lima x JK: Apt de Luxo e Vista",
  256759: "Alameda Lorena: Studio & Rooftop & Piscina",
  256772: "Refúgio Artístico de 2 Quartos c/ Vaga",
  256773: "Blue Tree: Heated Pool, Gym",
  264090: "Ibirapuera: Studio p/ 4 c/ Queen & Rooftop",
  264448: "Apt em Moema c/ Piscina na Cobertura & Ar",
  265988: "Refúgio nos Jardins com Vista",
  276493: "Refúgio de Luxo na Riviera: 5 Suítes & SPA",
  286118: "Itaim Bibi: Apt 2 Quartos a 280m Faria Lima",
  292407: "Jardins 5min Paulista: Luxo e Piscina",
  295822: "Studio Novo Pinheiros: Piscina, Gym",
  298263: "Paulista: Banheira, Garagem, 3 Quartos",
  350591: "Luxo charmoso c/ Piscina e Vista",
  351452: "Oscar Freire: Heated Pool, Gym, Sauna",
  352415: "Oscar Freire: Heated Pool, Gym, Sauna",
  352476: "2 Apts Oscar Freire: Piscina, Gym, Sauna",
  355410: "2 aptos | lazer | piscina | gym",
  363565: "Dois Apartamentos Aconchegantes no Itaim",
  372408: "Vila Nova Conceição: Apt 1 Quarto & Jacuzzi",
  399692: "Design e Luz no Itaim: Vista Faria Lima",
  399693: "Cobertura SPA c/ Sauna e Fitness prive Faria Lima",
  403141: "Charme, design e ar puro no coração dos Jardins",
  415609: "Verão na Riviera: Casa com Rooftop",
  416065: "Ibirapuera Duplex: 2 Suites, Gym, Pool",
  419541: "Apto Moderno Expo SP: Piscina, Gym",
  425586: "Casa pé na Areia com Piscina e Staff",
  446638: "Moema: Studio perto do Aeroporto Congonhas",
  456121: "Studio moderno c/ vista e lazer",
  457840: "Refúgio Moderno c/ Varanda",
  466159: "Pinheiros: Estúdio perto Hosp. Clínicas",
  474699: "Villa Arapiuns | Bangalô 2 quartos no Rio Arapiuns",
  476959: "Réveillon Mágico All inclusive Arapiuns |Virada 27",
  476983: "Villa Arapiuns | Bangalô 3 na beira do Arapiuns",
  476996: "Villa Arapiuns | Bangalô 5 na beira do Arapiuns",
  477017: "Villa Arapiuns | Bangalô 6 na beira do Arapiuns",
  477058: "Villa Arapiuns | Bangalô 8 na beira do Arapiuns",
  477231: "Villa Arapiuns | 6 bangalôs para grupo no Arapiuns",
  502743: "Expo SP |Vila Mariana: Gym e piscina",
  523807: "Casa de Design no Jardim América",
  534496: "Aconchego a 5min do Metrô Butantã",
  571801: "Vila Mariana: Studio p/ 4 c/ Lava e Seca",
  576254: "Higienópolis: Design e Piscina Panorâmica",
  580518: "Dois Studios Premium Perto do Metrô",
  589092: "Flat Tranquilo com Escritório e Varanda",
  589094: "Flat Luxuoso Perto da Avenida Paulista",
  590809: "Dois Flats com Piscina Perto da Paulista",
  591136: "Casa Frente Mar com Piscina em Maraú",
  591982: "Refúgio Versace perto do Ibirapuera",
  593069: "Studio Moderno ao Lado do Ibirapuera",
  593070: "Studio Prático no Metrô Vila Mariana",
  593071: "Studio Vista Skyline perto do Ibirapuera",
  594060: "Dois Studios para Quatro na Vila Mariana",
  596326: "Studio com Varanda e Academia na Mascote",
  596610: "Studio Design Grafite na Vila Mascote",
  597279: "Dois Studios Independentes na Mascote",
  601616: "Vila Olímpia: Loft Duplex c/ Vaga e Insper",
  603270: "Apê novo de 2 quartos com vista",
  612543: "Casa com 3 quartos e churrasqueira",
  618080: "Studio Novo na Vila Madalena com Varanda",
  619035: "Studio com varanda e vista no 18º",
  623458: "Apto 1 quarto perto do Ibirapuera",
  650975: "Apto 1 quarto, piscina e academia",
  652150: "2 aptos com piscina e academia",
  659109: "Studio com varanda perto do MASP",
};

const normalize = (title: string) =>
  title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const TITLE_COUNT = new Map<string, number>();
for (const title of Object.values(LEGACY_TITLES)) TITLE_COUNT.set(normalize(title), (TITLE_COUNT.get(normalize(title)) ?? 0) + 1);

/**
 * Where an old id goes: the current id of the same listing, "search" when the old listing is known but
 * no longer published (or cannot be matched for certain), null when the id was never an old listing id.
 */
export async function legacyListingId(oldId: number): Promise<number | "search" | null> {
  const title = LEGACY_TITLES[oldId];
  const byHand = LEGACY_CODES[oldId];
  if (byHand === undefined && title === undefined) return null; // not an old id: no need to load the listings
  const listings = await getListings();
  if (byHand !== undefined) return listings.some((l) => l.id === byHand) ? byHand : "search";
  const wanted = normalize(title);
  if (!wanted || TITLE_COUNT.get(wanted) !== 1) return "search";
  const matches = listings.filter((l) => normalize(l.name) === wanted);
  return matches.length === 1 ? matches[0].id : "search";
}
