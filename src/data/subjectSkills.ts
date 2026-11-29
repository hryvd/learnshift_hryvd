import type { SubjectId } from './localQuestions';
import type { LText } from '@/i18n/useT';

export type SubjectSkillNode = {
  id: string;
  name: LText;
  short: LText;
  prereqs: string[];
  pos: { x: number; y: number };
  topicKeywords: string[];
};

export type GraphSubjectId = Exclude<SubjectId, 'math'>;

const WEAK = 0.6;
const PRIOR = 0.3;
const BKT_T = 0.14;
const BKT_S = 0.1;
const BKT_G = 0.25;
const DAMPING = 0.18;

const ENGLISH_NODES: SubjectSkillNode[] = [
  {
    id: 'en_vocab',
    name: { en: 'Phonics & Vocabulary', fil: 'Tunog at Talasalitaan' },
    short: { en: 'Vocab', fil: 'Vocab' },
    prereqs: [],
    pos: { x: 0.22, y: 0.08 },
    topicKeywords: [
      'sound', 'rhyme', 'rhyming', 'alphabet', 'sight', 'syllable', 'synonym', 'antonym',
      'homophone', 'homograph', 'word', 'prefix', 'suffix', 'root', 'spelling', 'vocabulary',
      'connotation', 'denotation', 'analogy', 'analogies', 'context', 'abbreviat',
    ],
  },
  {
    id: 'en_grammar',
    name: { en: 'Grammar & Parts of Speech', fil: 'Balarila at Pangngalan' },
    short: { en: 'Grammar', fil: 'Grammar' },
    prereqs: ['en_vocab'],
    pos: { x: 0.78, y: 0.08 },
    topicKeywords: [
      'noun', 'verb', 'pronoun', 'adjective', 'adverb', 'article', 'tense', 'possessive',
      'plural', 'capital', 'punctuation', 'preposition', 'contraction', 'modal', 'verbal',
      'gerund', 'grammar', 'modifier',
    ],
  },
  {
    id: 'en_sentences',
    name: { en: 'Sentences & Clauses', fil: 'Pangungusap at Sugnay' },
    short: { en: 'Sentences', fil: 'Sentences' },
    prereqs: ['en_grammar'],
    pos: { x: 0.24, y: 0.45 },
    topicKeywords: [
      'sentence', 'subject', 'predicate', 'conjunction', 'clause', 'phrase', 'parallel',
      'active', 'passive', 'conditional', 'direct speech', 'reported speech', 'quotation',
    ],
  },
  {
    id: 'en_reading',
    name: { en: 'Reading & Inference', fil: 'Pagbasa at Paghihinuha' },
    short: { en: 'Reading', fil: 'Reading' },
    prereqs: ['en_vocab', 'en_sentences'],
    pos: { x: 0.76, y: 0.45 },
    topicKeywords: [
      'reading', 'detail', 'main idea', 'inference', 'prediction', 'conclusion', 'summary',
      'summarizing', 'cause', 'effect', 'fact', 'opinion', 'sequence', 'compare', 'comparison',
      'author', 'text', 'reliable', 'source', 'claim', 'evidence', 'bias', 'media',
    ],
  },
  {
    id: 'en_figurative',
    name: { en: 'Literature & Devices', fil: 'Panitikan at Tayutay' },
    short: { en: 'Literature', fil: 'Literature' },
    prereqs: ['en_reading'],
    pos: { x: 0.24, y: 0.86 },
    topicKeywords: [
      'figurative', 'metaphor', 'simile', 'idiom', 'poetry', 'story', 'theme', 'tone',
      'mood', 'character', 'conflict', 'plot', 'myth', 'epic', 'literature', 'irony',
      'symbol', 'drama', 'archetype', 'point of view',
    ],
  },
  {
    id: 'en_writing',
    name: { en: 'Writing & Rhetoric', fil: 'Pagsulat at Retorika' },
    short: { en: 'Writing', fil: 'Writing' },
    prereqs: ['en_sentences', 'en_reading'],
    pos: { x: 0.76, y: 0.86 },
    topicKeywords: [
      'writing', 'outlin', 'transition', 'argument', 'thesis', 'persuasi', 'rhetoric',
      'research', 'citation', 'citing', 'revision', 'cohesion', 'paraphras', 'speech',
      'listening', 'polite', 'formal', 'dictionary', 'book parts', 'reference', 'note-taking',
    ],
  },
];

const FILIPINO_NODES: SubjectSkillNode[] = [
  {
    id: 'fil_ponolohiya',
    name: { en: 'Phonology & Vocabulary', fil: 'Ponolohiya at Talasalitaan' },
    short: { en: 'Talasalitaan', fil: 'Talasalitaan' },
    prereqs: [],
    pos: { x: 0.22, y: 0.08 },
    topicKeywords: [
      'tunog', 'pantig', 'tugma', 'magkasingkahulugan', 'kasingkahulugan', 'magkasalungat',
      'kasalungat', 'klaster', 'tambalan', 'salita', 'panlapi', 'baybay', 'diin', 'bilang',
      'kulay', 'alpabeto', 'denotasyon', 'konotasyon', 'kahulugan',
    ],
  },
  {
    id: 'fil_gramatika',
    name: { en: 'Parts of Speech', fil: 'Bahagi ng Pananalita' },
    short: { en: 'Gramatika', fil: 'Gramatika' },
    prereqs: ['fil_ponolohiya'],
    pos: { x: 0.78, y: 0.08 },
    topicKeywords: [
      'pangngalan', 'panghalip', 'pandiwa', 'pang-uri', 'pang-abay', 'pang-ukol', 'pangatnig',
      'pang-ugnay', 'pamilang', 'aspekto', 'pokus', 'kaantasan', 'bantas', 'malaking titik',
      'ng at nang', 'may at mayroon', 'din at rin', 'po', 'kilos',
    ],
  },
  {
    id: 'fil_pangungusap',
    name: { en: 'Sentences & Clauses', fil: 'Pangungusap at Sugnay' },
    short: { en: 'Pangungusap', fil: 'Pangungusap' },
    prereqs: ['fil_gramatika'],
    pos: { x: 0.24, y: 0.45 },
    topicKeywords: ['pangungusap', 'simuno', 'panaguri', 'sugnay', 'uri ng pangungusap', 'panuto'],
  },
  {
    id: 'fil_pagunawa',
    name: { en: 'Reading Comprehension', fil: 'Pag-unawa sa Binasa' },
    short: { en: 'Pag-unawa', fil: 'Pag-unawa' },
    prereqs: ['fil_ponolohiya', 'fil_pangungusap'],
    pos: { x: 0.76, y: 0.45 },
    topicKeywords: [
      'pag-unawa', 'pagbasa', 'hinuha', 'sanhi', 'bunga', 'pangunahing diwa', 'katotohanan',
      'opinyon', 'pagbubuod', 'layunin', 'sanggunian', 'balita', 'sunod', 'larawan', 'kilatis',
    ],
  },
  {
    id: 'fil_panitikan',
    name: { en: 'Literature & Figures', fil: 'Tayutay at Panitikan' },
    short: { en: 'Panitikan', fil: 'Panitikan' },
    prereqs: ['fil_pagunawa'],
    pos: { x: 0.24, y: 0.86 },
    topicKeywords: [
      'tayutay', 'panitikan', 'kuwento', 'pabula', 'alamat', 'epiko', 'salawikain', 'idyoma',
      'pagtutulad', 'pagwawangis', 'personipikasyon', 'simbolismo', 'tauhan', 'tunggalian',
      'banghay', 'tema', 'tono', 'karunungang', 'awit', 'korido', 'damdamin',
    ],
  },
  {
    id: 'fil_pagsulat',
    name: { en: 'Writing & Rhetoric', fil: 'Pagsulat at Retorika' },
    short: { en: 'Pagsulat', fil: 'Pagsulat' },
    prereqs: ['fil_pangungusap', 'fil_pagunawa'],
    pos: { x: 0.76, y: 0.86 },
    topicKeywords: [
      'pagsulat', 'liham', 'uulat', 'pakikipagtalastasan', 'talakayan', 'pangangatwiran',
      'pormal', 'wika', 'media', 'kohesyon', 'akademiko', 'pakikinig', 'pagsasalita',
    ],
  },
];

const SCIENCE_NODES: SubjectSkillNode[] = [
  {
    id: 'sci_living',
    name: { en: 'Living Things & Senses', fil: 'Buhay at Pandama' },
    short: { en: 'Life Sci', fil: 'Life Sci' },
    prereqs: [],
    pos: { x: 0.22, y: 0.08 },
    topicKeywords: [
      'sense', 'living', 'plant', 'animal', 'growth', 'habitat', 'healthy', 'food',
      'body part', 'microorganism', 'reproduction', 'cell',
    ],
  },
  {
    id: 'sci_matter',
    name: { en: 'Matter & Materials', fil: 'Materya at Pagbabago' },
    short: { en: 'Matter', fil: 'Matter' },
    prereqs: [],
    pos: { x: 0.78, y: 0.08 },
    topicKeywords: [
      'material', 'matter', 'mixture', 'solution', 'acid', 'base', 'element', 'compound',
      'atom', 'periodic', 'chemical', 'particle', 'mole', 'biomolecule', 'carbon',
    ],
  },
  {
    id: 'sci_forces',
    name: { en: 'Forces, Motion & Energy', fil: 'Puwersa at Enerhiya' },
    short: { en: 'Physics', fil: 'Physics' },
    prereqs: ['sci_matter'],
    pos: { x: 0.24, y: 0.45 },
    topicKeywords: [
      'force', 'motion', 'energy', 'sound', 'light', 'heat', 'magnet', 'electric', 'gravity',
      'friction', 'machine', 'newton', 'wave', 'work', 'power', 'momentum', 'optics',
    ],
  },
  {
    id: 'sci_earth',
    name: { en: 'Earth, Weather & Space', fil: 'Mundo at Kalawakan' },
    short: { en: 'Earth', fil: 'Earth' },
    prereqs: ['sci_matter'],
    pos: { x: 0.76, y: 0.45 },
    topicKeywords: [
      'weather', 'earth', 'soil', 'water cycle', 'sun', 'moon', 'volcano', 'earthquake',
      'season', 'solar', 'atmosphere', 'climate', 'typhoon', 'constellation', 'plate', 'day and night',
    ],
  },
  {
    id: 'sci_systems',
    name: { en: 'Body Systems & Ecology', fil: 'Katawan at Ekolohiya' },
    short: { en: 'Systems', fil: 'Systems' },
    prereqs: ['sci_living'],
    pos: { x: 0.24, y: 0.86 },
    topicKeywords: [
      'human body', 'digestive', 'ecosystem', 'food chain', 'food web', 'vertebrate',
      'invertebrate', 'skeletal', 'muscular', 'respirat', 'circulat', 'nervous', 'endocrine',
      'genetics', 'dna', 'evolution', 'biodiversity', 'ecology', 'homeostasis', 'photosynthesis',
    ],
  },
  {
    id: 'sci_inquiry',
    name: { en: 'Scientific Inquiry & Safety', fil: 'Pagsusuri at Kaligtasan' },
    short: { en: 'Inquiry', fil: 'Inquiry' },
    prereqs: ['sci_forces', 'sci_systems'],
    pos: { x: 0.76, y: 0.86 },
    topicKeywords: [
      'investigation', 'measurement', 'disaster', 'safety', 'waste', 'environment',
      'taxonomy', 'preparedness', 'conservation',
    ],
  },
];

const AP_NODES: SubjectSkillNode[] = [
  {
    id: 'ap_pamayanan',
    name: { en: 'Self & Community', fil: 'Sarili at Pamayanan' },
    short: { en: 'Pamayanan', fil: 'Pamayanan' },
    prereqs: [],
    pos: { x: 0.22, y: 0.08 },
    topicKeywords: [
      'sarili', 'pamilya', 'paaralan', 'paggalang', 'tahanan', 'komunidad', 'pakikipagkapwa',
      'lingkod', 'pagkakaisa', 'pakikiisa', 'pagdiriwang', 'pagkakaiba', 'kultura',
    ],
  },
  {
    id: 'ap_heograpiya',
    name: { en: 'Geography & Resources', fil: 'Heograpiya at Likas-Yaman' },
    short: { en: 'Heograpiya', fil: 'Heograpiya' },
    prereqs: ['ap_pamayanan'],
    pos: { x: 0.78, y: 0.08 },
    topicKeywords: [
      'heograpiya', 'mapa', 'direksiyon', 'likas', 'lalawigan', 'anyong', 'klima', 'pilipinas',
      'lokasyon', 'pulo', 'teritoryo', 'asya', 'rehiyon', 'monsoon', 'ilog', 'kapaligiran',
    ],
  },
  {
    id: 'ap_kasaysayan',
    name: { en: 'History & Heritage', fil: 'Kasaysayan at Pamana' },
    short: { en: 'Kasaysayan', fil: 'Kasaysayan' },
    prereqs: ['ap_heograpiya'],
    pos: { x: 0.24, y: 0.45 },
    topicKeywords: [
      'kasaysayan', 'sinauna', 'kolonyalismo', 'espanyol', 'espanya', 'propaganda', 'rizal',
      'katipunan', 'kalayaan', 'republika', 'digmaan', 'komonwelt', 'batas militar',
      'himagsikan', 'bayani', 'imperyo', 'egypt', 'greece', 'renaissance', 'rebolusyon', 'cold war',
    ],
  },
  {
    id: 'ap_pamahalaan',
    name: { en: 'Government & Rights', fil: 'Pamahalaan at Karapatan' },
    short: { en: 'Sibika', fil: 'Sibika' },
    prereqs: ['ap_pamayanan', 'ap_kasaysayan'],
    pos: { x: 0.76, y: 0.45 },
    topicKeywords: [
      'pamahalaan', 'karapatan', 'pananagutan', 'pagkamamamayan', 'tuntunin', 'demokrasya',
      'asean', 'united nations', 'people power', 'pakikilahok', 'tungkulin', 'kaligtasan',
    ],
  },
  {
    id: 'ap_ekonomiks',
    name: { en: 'Economics & Livelihood', fil: 'Ekonomiks at Kabuhayan' },
    short: { en: 'Ekonomiks', fil: 'Ekonomiks' },
    prereqs: ['ap_heograpiya', 'ap_pamahalaan'],
    pos: { x: 0.24, y: 0.86 },
    topicKeywords: [
      'ekonomiks', 'kakapusan', 'demand', 'supply', 'badyet', 'implasyon', 'buwis',
      'mamimili', 'pag-iimpok', 'pamilihan', 'kabuhayan', 'hanapbuhay', 'kalakalan',
      'produksiyon', 'kooperatiba', 'entrepreneurship', 'pag-unlad', 'paggawa',
    ],
  },
  {
    id: 'ap_isyu',
    name: { en: 'Contemporary Issues', fil: 'Kontemporaryong Isyu' },
    short: { en: 'Isyu', fil: 'Isyu' },
    prereqs: ['ap_pamahalaan', 'ap_ekonomiks'],
    pos: { x: 0.76, y: 0.86 },
    topicKeywords: [
      'isyu', 'globalisasyon', 'migrasyon', 'diskriminasyon', 'korapsiyon', 'kahirapan',
      'digital', 'pribasiya', 'sakuna', 'disaster', 'kasarian', 'edukasyon', 'likas-kayang',
    ],
  },
];

export const SUBJECT_SKILL_GRAPHS: Record<GraphSubjectId, SubjectSkillNode[]> = {
  english: ENGLISH_NODES,
  filipino: FILIPINO_NODES,
  science: SCIENCE_NODES,
  'araling-panlipunan': AP_NODES,
};

export function getSubjectNodes(subject: GraphSubjectId): SubjectSkillNode[] {
  return SUBJECT_SKILL_GRAPHS[subject];
}

export function matchSubjectSkill(subject: SubjectId, topic?: string): string | null {
  if (subject === 'math') return null;
  const nodes = SUBJECT_SKILL_GRAPHS[subject];
  if (!nodes) return null;
  const normalized = (topic ?? '').trim().toLowerCase();
  if (normalized) {
    for (const node of nodes) {
      if (node.topicKeywords.some((kw) => normalized.includes(kw))) return node.id;
    }
  }
  return nodes[0]?.id ?? null;
}

export function updateSubjectMastery(
  map: Readonly<Record<string, number>>,
  skillId: string,
  correct: boolean,
  seconds = 8,
): Record<string, number> {
  const p = map[skillId] ?? PRIOR;
  const rushed = seconds < 3;
  const slip = rushed ? Math.min(0.3, BKT_S + 0.1) : BKT_S;
  const posterior = correct
    ? (p * (1 - slip)) / (p * (1 - slip) + (1 - p) * BKT_G)
    : (p * slip) / (p * slip + (1 - p) * (1 - BKT_G));
  const learned = posterior + (1 - posterior) * BKT_T;
  const next = Math.max(0.02, Math.min(0.99, p + DAMPING * (learned - p)));
  return { ...map, [skillId]: next };
}

function findRoot(
  nodesById: Record<string, SubjectSkillNode>,
  masteryMap: Readonly<Record<string, number>>,
  target: string,
  seen = new Set<string>(),
): string {
  seen.add(target);
  const prereqs = nodesById[target]?.prereqs ?? [];
  const weak = prereqs
    .filter((id) => !seen.has(id) && (masteryMap[id] ?? PRIOR) < WEAK)
    .sort((a, b) => (masteryMap[a] ?? PRIOR) - (masteryMap[b] ?? PRIOR));
  if (weak.length === 0) return target;
  return findRoot(nodesById, masteryMap, weak[0], seen);
}

export function subjectRootGap(
  nodes: readonly SubjectSkillNode[],
  masteryMap: Readonly<Record<string, number>>,
): { root: string; blocked: string[] } {
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n])) as Record<string, SubjectSkillNode>;
  const sorted = [...nodes].sort((a, b) => (masteryMap[a.id] ?? PRIOR) - (masteryMap[b.id] ?? PRIOR));
  const weakest = sorted[0]?.id ?? nodes[0]?.id ?? '';
  const root = weakest ? findRoot(byId, masteryMap, weakest) : '';
  const blocked: string[] = [];
  const walk = (id: string) => {
    for (const n of nodes) {
      if (n.prereqs.includes(id) && (masteryMap[n.id] ?? PRIOR) < WEAK && !blocked.includes(n.id)) {
        blocked.push(n.id);
        walk(n.id);
      }
    }
  };
  if (root) walk(root);
  blocked.sort((a, b) => (masteryMap[a] ?? PRIOR) - (masteryMap[b] ?? PRIOR));
  return { root, blocked };
}

const PITCH_SUBJECT_DEFAULTS: Record<string, number> = {
  en_vocab: 0.78,
  en_grammar: 0.64,
  en_sentences: 0.52,
  en_reading: 0.68,
  en_figurative: 0.44,
  en_writing: 0.49,
  fil_ponolohiya: 0.81,
  fil_gramatika: 0.56,
  fil_pangungusap: 0.62,
  fil_pagunawa: 0.72,
  fil_panitikan: 0.48,
  fil_pagsulat: 0.53,
  sci_living: 0.76,
  sci_matter: 0.46,
  sci_forces: 0.41,
  sci_earth: 0.69,
  sci_systems: 0.63,
  sci_inquiry: 0.55,
  ap_pamayanan: 0.84,
  ap_heograpiya: 0.71,
  ap_kasaysayan: 0.54,
  ap_pamahalaan: 0.61,
  ap_ekonomiks: 0.42,
  ap_isyu: 0.49,
};

export function defaultSubjectMastery(isPitch: boolean): Record<string, number> {
  if (isPitch) return { ...PITCH_SUBJECT_DEFAULTS };
  const out: Record<string, number> = {};
  for (const nodes of Object.values(SUBJECT_SKILL_GRAPHS)) {
    for (const n of nodes) out[n.id] = PRIOR;
  }
  return out;
}
