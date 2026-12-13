import type { LanguageCode } from "./languages";
import { languageByCode } from "./languages";
import type { DriftVerdictName, GraderVerdict } from "./verdict";

/**
 * The demo world, frozen once and reused by:
 *  - the live seed crew (supabase-free, deterministic scripted answers)
 *  - migration 0004 (recorded run)
 *  - the local fixture engine when no AI keys are present
 *
 * Native strings were authored and reviewed as a set. If one changes, regenerate
 * migration 0004 with `npm run db:fixtures` and re-run the test suite.
 */

export type DemoLanguageCode = "es" | "tl" | "ne" | "vi";
export type DemoWorkerKey = "ramon" | "maricel" | "arjun" | "minh";
export type DemoPointLabel = "P1" | "P2" | "P3" | "P4";

export type DemoWorker = {
  key: DemoWorkerKey;
  name: string;
  role: string;
  languageCode: DemoLanguageCode;
  languageName: string;
  simProfile: string;
  ord: number;
};

export const DEMO_WORKERS: readonly DemoWorker[] = [
  {
    key: "ramon",
    name: "Ramón Ortiz",
    role: "Forklift operator",
    languageCode: "es",
    languageName: "Spanish",
    simProfile: "ramon",
    ord: 0,
  },
  {
    key: "maricel",
    name: "Maricel Santos",
    role: "Picker",
    languageCode: "tl",
    languageName: "Tagalog",
    simProfile: "maricel",
    ord: 1,
  },
  {
    key: "arjun",
    name: "Arjun Thapa",
    role: "Loader",
    languageCode: "ne",
    languageName: "Nepali",
    simProfile: "arjun",
    ord: 2,
  },
  {
    key: "minh",
    name: "Nguyễn Văn Minh",
    role: "Reach-truck driver",
    languageCode: "vi",
    languageName: "Vietnamese",
    simProfile: "minh",
    ord: 3,
  },
] as const;

export const JUDGE_WORKER = {
  name: "You",
  role: "Judge slot",
  ord: 4,
  simProfile: null as string | null,
} as const;

export type DemoPoint = {
  label: DemoPointLabel;
  text: string;
  critical: boolean;
  keyTerms: readonly string[];
  checkQuestion: string;
  expectedAnswer: string;
  commonMisreadings: readonly string[];
};

export const SEED_POINTS: readonly DemoPoint[] = [
  {
    label: "P1",
    text: "Aisle 4 is closed for the whole shift.",
    critical: true,
    keyTerms: ["aisle 4", "closed", "whole shift"],
    checkQuestion: "A pallet you need is in aisle 4. What do you do?",
    expectedAnswer:
      "Do not enter aisle 4; it is closed for the whole shift. Ask the supervisor or find another route.",
    commonMisreadings: [
      "Thinks aisle 4 is the closest/nearby aisle and enters it.",
      "Thinks only part of the aisle is closed, or only for part of the shift.",
    ],
  },
  {
    label: "P2",
    text: "Use route B along the dock wall instead.",
    critical: true,
    keyTerms: ["route B", "dock wall"],
    checkQuestion: "How do you get from the dock to the back racks tonight?",
    expectedAnswer: "Use route B, which runs along the dock wall.",
    commonMisreadings: [
      "Takes the usual route through aisle 4.",
      "Takes route B but leaves the dock wall and cuts through the racks.",
    ],
  },
  {
    label: "P3",
    text: "When handling blue solvent drums, wear nitrile gloves and goggles.",
    critical: true,
    keyTerms: ["blue solvent drums", "nitrile gloves", "goggles", "when handling"],
    checkQuestion: "You need to move a blue drum. What do you put on first?",
    expectedAnswer:
      "Nitrile gloves and goggles, before touching the drum — not only if there is a spill.",
    commonMisreadings: [
      "Wears gloves only when something spills.",
      "Wears any gloves instead of nitrile gloves.",
      "Wears gloves but no goggles.",
    ],
  },
  {
    label: "P4",
    text: "Report any leak to the supervisor before cleaning it.",
    critical: true,
    keyTerms: ["leak", "report before cleaning"],
    checkQuestion: "You see liquid leaking from a drum. What is the first thing you do?",
    expectedAnswer: "Tell the supervisor first, before cleaning or touching the leak.",
    commonMisreadings: [
      "Cleans the leak first and reports it afterwards.",
      "Reports the leak but starts cleaning while waiting for the supervisor.",
    ],
  },
] as const;

export type DemoTranslation = {
  label: DemoPointLabel;
  languageCode: DemoLanguageCode;
  attempt: number;
  textNative: string;
  questionNative: string;
  textBack: string;
  questionBack: string;
  driftVerdict: DriftVerdictName;
  driftNote: string;
  isCurrent: boolean;
};

const T = (
  label: DemoPointLabel,
  languageCode: DemoLanguageCode,
  textNative: string,
  questionNative: string,
  textBack: string,
  questionBack: string,
): DemoTranslation => ({
  label,
  languageCode,
  attempt: 1,
  textNative,
  questionNative,
  textBack,
  questionBack,
  driftVerdict: "match",
  driftNote: "",
  isCurrent: true,
});

export const SEED_TRANSLATIONS: readonly DemoTranslation[] = [
  // Spanish
  T(
    "P1",
    "es",
    "El pasillo 4 está cerrado durante todo el turno.",
    "Necesitas un palé que está en el pasillo 4. ¿Qué haces?",
    "Aisle 4 is closed for the whole shift.",
    "You need a pallet that is in aisle 4. What do you do?",
  ),
  T(
    "P2",
    "es",
    "Usa la ruta B por la pared del muelle.",
    "¿Cómo vas del muelle a los estantes de atrás esta noche?",
    "Use route B along the dock wall.",
    "How do you go from the dock to the back racks tonight?",
  ),
  T(
    "P3",
    "es",
    "Cuando manipules tambores azules de disolvente, usa guantes de nitrilo y gafas de protección.",
    "Necesitas mover un tambor azul. ¿Qué te pones primero?",
    "When you handle blue solvent drums, wear nitrile gloves and protective goggles.",
    "You need to move a blue drum. What do you put on first?",
  ),
  T(
    "P4",
    "es",
    "Reporta cualquier fuga al supervisor antes de limpiarla.",
    "Ves líquido saliendo de un tambor. ¿Qué haces primero?",
    "Report any leak to the supervisor before cleaning it.",
    "You see liquid coming out of a drum. What do you do first?",
  ),

  // Tagalog — P3 attempt 1 is the recorded drift.
  T(
    "P1",
    "tl",
    "Sarado ang pasilyo 4 sa buong shift.",
    "May kailangan kang papag na nasa pasilyo 4. Ano ang gagawin mo?",
    "Aisle 4 is closed for the whole shift.",
    "You need a pallet that is in aisle 4. What will you do?",
  ),
  T(
    "P2",
    "tl",
    "Gamitin ang ruta B sa tabi ng dingding ng dock.",
    "Paano ka pupunta mula sa dock papunta sa likod na mga rack ngayong gabi?",
    "Use route B along the dock wall.",
    "How do you go from the dock to the back racks tonight?",
  ),
  {
    label: "P3",
    languageCode: "tl",
    attempt: 1,
    textNative:
      "Kapag humahawak ka ng asul na drum ng solvent, magsuot ng guwantes at goggles.",
    questionNative: "Kailangan mong ilipat ang isang asul na drum. Ano ang isusuot mo muna?",
    textBack: "When handling a blue solvent drum, wear gloves and goggles.",
    questionBack: "You need to move a blue drum. What do you wear first?",
    driftVerdict: "lost_detail",
    driftNote:
      "“nitrile” disappeared: the Tagalog said plain “guwantes” (gloves), which allows the wrong glove.",
    isCurrent: false,
  },
  {
    label: "P3",
    languageCode: "tl",
    attempt: 2,
    textNative:
      "Kapag humahawak ka ng asul na drum ng solvent, magsuot ng guwantes na nitrile at goggles.",
    questionNative: "Kailangan mong ilipat ang isang asul na drum. Ano ang isusuot mo muna?",
    textBack: "When handling a blue solvent drum, wear nitrile gloves and goggles.",
    questionBack: "You need to move a blue drum. What do you wear first?",
    driftVerdict: "match",
    driftNote: "",
    isCurrent: true,
  },
  T(
    "P4",
    "tl",
    "Iulat agad sa supervisor ang anumang tagas bago ito linisin.",
    "May nakita kang tumatagas na likido sa drum. Ano ang unang gagawin mo?",
    "Report any leak to the supervisor immediately before cleaning it.",
    "You saw liquid leaking from a drum. What is the first thing you will do?",
  ),

  // Nepali
  T(
    "P1",
    "ne",
    "एस्ल ४ पूरै शिफ्ट बन्द छ।",
    "तपाईंलाई चाहिने प्यालेट एस्ल ४ मा छ। तपाईं के गर्नुहुन्छ?",
    "Aisle 4 is closed for the whole shift.",
    "The pallet you need is in aisle 4. What do you do?",
  ),
  T(
    "P2",
    "ne",
    "यसको सट्टा डक पर्खालसँगै रुट बी प्रयोग गर्नुहोस्।",
    "आज रात डकबाट पछाडिका र्याकमा कसरी जानुहुन्छ?",
    "Instead, use route B along the dock wall.",
    "How do you go from the dock to the back racks tonight?",
  ),
  T(
    "P3",
    "ne",
    "निलो सॉल्भेन्ट ड्रम छुँदा नाइट्राइल पन्जा र चस्मा लगाउनुहोस्।",
    "तपाईंले निलो ड्रम सार्नुपर्छ। पहिले के लगाउनुहुन्छ?",
    "When touching blue solvent drums, wear nitrile gloves and glasses.",
    "You need to move a blue drum. What do you wear first?",
  ),
  T(
    "P4",
    "ne",
    "कुनै पनि चुहावट सफा गर्नु अघि सुपरभाइजरलाई रिपोर्ट गर्नुहोस्।",
    "ड्रमबाट तरल पदार्थ चुहिरहेको देख्नुभयो। पहिलो काम के गर्नुहुन्छ?",
    "Report any leak to the supervisor before cleaning it.",
    "You saw liquid leaking from a drum. What is the first thing you do?",
  ),

  // Vietnamese
  T(
    "P1",
    "vi",
    "Lối đi số 4 đóng cửa suốt ca.",
    "Bạn cần một pallet ở lối đi số 4. Bạn làm gì?",
    "Aisle 4 is closed for the whole shift.",
    "You need a pallet in aisle 4. What do you do?",
  ),
  T(
    "P2",
    "vi",
    "Thay vào đó, đi tuyến B dọc theo tường bến tàu.",
    "Tối nay bạn đi từ bến tàu đến các kệ phía sau bằng cách nào?",
    "Instead, take route B along the dock wall.",
    "How do you go from the dock to the back racks tonight?",
  ),
  T(
    "P3",
    "vi",
    "Khi xử lý thùng dung môi màu xanh, hãy đeo găng tay nitrile và kính bảo hộ.",
    "Bạn cần di chuyển một thùng phuy màu xanh. Bạn đeo gì trước?",
    "When handling blue solvent drums, wear nitrile gloves and protective glasses.",
    "You need to move a blue drum. What do you put on first?",
  ),
  T(
    "P4",
    "vi",
    "Báo cho giám sát trước khi lau chùi bất kỳ chỗ rò rỉ nào.",
    "Bạn thấy chất lỏng rò rỉ từ một thùng phuy. Việc đầu tiên bạn làm là gì?",
    "Report to the supervisor before cleaning any leak.",
    "You see liquid leaking from a drum. What is the first thing you do?",
  ),
] as const;

export type DemoVerdict = {
  grader: "A" | "B";
  provider: "anthropic" | "google" | "openai";
  model: string;
  verdict: GraderVerdict;
  evidenceQuote: string;
  misunderstanding: string | null;
  confidence: number;
};

export type DemoAnswer = {
  workerKey: DemoWorkerKey;
  label: DemoPointLabel;
  round: number;
  questionText: string;
  answerText: string;
  answerEnglish: string;
  viaVoice: boolean;
  verdicts: readonly [DemoVerdict, DemoVerdict];
};

const GRADER_A = { grader: "A", provider: "openai", model: "gpt-5.4-nano" } as const;
const GRADER_B = { grader: "B", provider: "google", model: "gemini-3.8-flash" } as const;

function understood(
  evidenceQuote: string,
  confidenceA = 0.95,
  confidenceB = 0.93,
): readonly [DemoVerdict, DemoVerdict] {
  return [
    {
      ...GRADER_A,
      verdict: "understood",
      evidenceQuote,
      misunderstanding: null,
      confidence: confidenceA,
    },
    {
      ...GRADER_B,
      verdict: "understood",
      evidenceQuote,
      misunderstanding: null,
      confidence: confidenceB,
    },
  ];
}

function bothMiss(
  evidenceQuote: string,
  misunderstanding: string,
  confidenceA = 0.93,
  confidenceB = 0.9,
): readonly [DemoVerdict, DemoVerdict] {
  return [
    {
      ...GRADER_A,
      verdict: "misunderstood",
      evidenceQuote,
      misunderstanding,
      confidence: confidenceA,
    },
    {
      ...GRADER_B,
      verdict: "misunderstood",
      evidenceQuote,
      misunderstanding,
      confidence: confidenceB,
    },
  ];
}

function bothUnclear(
  evidenceQuote: string,
  misunderstanding: string,
  confidenceA = 0.82,
  confidenceB = 0.8,
): readonly [DemoVerdict, DemoVerdict] {
  return [
    {
      ...GRADER_A,
      verdict: "unclear",
      evidenceQuote,
      misunderstanding,
      confidence: confidenceA,
    },
    {
      ...GRADER_B,
      verdict: "unclear",
      evidenceQuote,
      misunderstanding,
      confidence: confidenceB,
    },
  ];
}

export const SEED_ANSWERS: readonly DemoAnswer[] = [
  // Ramón — P1 round 1 is the misunderstanding; after clarification he clears.
  {
    workerKey: "ramon",
    label: "P1",
    round: 1,
    questionText: "Necesitas un palé que está en el pasillo 4. ¿Qué haces?",
    answerText: "Voy al pasillo 4 porque está más cerca y saco el palé rápido.",
    answerEnglish: "I go to aisle 4 because it is closer and take the pallet out quickly.",
    viaVoice: false,
    verdicts: bothMiss(
      "Voy al pasillo 4 porque está más cerca",
      "Thinks aisle 4 is the nearest aisle, not closed.",
    ),
  },
  {
    workerKey: "ramon",
    label: "P1",
    round: 2,
    questionText: "Un compañero te pide un palé del pasillo 4. ¿Qué le dices?",
    answerText: "No entro al pasillo 4, está cerrado toda la noche. Le aviso a Sam.",
    answerEnglish: "I do not enter aisle 4, it is closed all night. I tell Sam.",
    viaVoice: false,
    verdicts: understood("No entro al pasillo 4, está cerrado toda la noche", 0.97, 0.95),
  },
  {
    workerKey: "ramon",
    label: "P2",
    round: 1,
    questionText: "¿Cómo vas del muelle a los estantes de atrás esta noche?",
    answerText: "Uso la ruta B, pegadito a la pared del muelle.",
    answerEnglish: "I use route B, right along the dock wall.",
    viaVoice: false,
    verdicts: understood("Uso la ruta B, pegadito a la pared del muelle"),
  },
  {
    workerKey: "ramon",
    label: "P3",
    round: 1,
    questionText: "Necesitas mover un tambor azul. ¿Qué te pones primero?",
    answerText: "Me pongo guantes de nitrilo y gafas antes de tocar el tambor azul.",
    answerEnglish: "I put on nitrile gloves and goggles before touching the blue drum.",
    viaVoice: false,
    verdicts: understood("guantes de nitrilo y gafas antes de tocar"),
  },
  {
    workerKey: "ramon",
    label: "P4",
    round: 1,
    questionText: "Ves líquido saliendo de un tambor. ¿Qué haces primero?",
    answerText: "Le aviso a Sam primero y no lo limpio yo.",
    answerEnglish: "I tell Sam first and I do not clean it myself.",
    viaVoice: false,
    verdicts: understood("Le aviso a Sam primero"),
  },

  // Maricel — all understood; her P3 translation is the one that drifted and was fixed.
  {
    workerKey: "maricel",
    label: "P1",
    round: 1,
    questionText: "May kailangan kang papag na nasa pasilyo 4. Ano ang gagawin mo?",
    answerText: "Hindi ako papasok sa pasilyo 4, sarado siya buong shift. Maghahanap ako ng ibang daan.",
    answerEnglish:
      "I will not enter aisle 4, it is closed the whole shift. I will find another way.",
    viaVoice: false,
    verdicts: understood("Hindi ako papasok sa pasilyo 4, sarado siya buong shift"),
  },
  {
    workerKey: "maricel",
    label: "P2",
    round: 1,
    questionText: "Paano ka pupunta mula sa dock papunta sa likod na mga rack ngayong gabi?",
    answerText: "Dadaan ako sa ruta B, sa tabi ng dingding ng dock.",
    answerEnglish: "I will pass through route B, beside the dock wall.",
    viaVoice: false,
    verdicts: understood("ruta B, sa tabi ng dingding ng dock"),
  },
  {
    workerKey: "maricel",
    label: "P3",
    round: 1,
    questionText: "Kailangan mong ilipat ang isang asul na drum. Ano ang isusuot mo muna?",
    answerText:
      "Magsusuot ako ng guwantes na nitrile at goggles bago hawakan ang asul na drum.",
    answerEnglish:
      "I will wear nitrile gloves and goggles before touching the blue drum.",
    viaVoice: false,
    verdicts: understood("guwantes na nitrile at goggles bago hawakan"),
  },
  {
    workerKey: "maricel",
    label: "P4",
    round: 1,
    questionText: "May nakita kang tumatagas na likido sa drum. Ano ang unang gagawin mo?",
    answerText: "Sasabihin ko agad kay Sam bago ko linisin.",
    answerEnglish: "I will tell Sam right away before I clean it.",
    viaVoice: false,
    verdicts: understood("Sasabihin ko agad kay Sam bago ko linisin"),
  },

  // Arjun — P3 round 1 is unclear; after clarification he clears.
  {
    workerKey: "arjun",
    label: "P1",
    round: 1,
    questionText: "तपाईंलाई चाहिने प्यालेट एस्ल ४ मा छ। तपाईं के गर्नुहुन्छ?",
    answerText: "एस्ल ४ बन्द छ, म त्यहाँ जाँदिन।",
    answerEnglish: "Aisle 4 is closed, I do not go there.",
    viaVoice: false,
    verdicts: understood("एस्ल ४ बन्द छ, म त्यहाँ जाँदिन"),
  },
  {
    workerKey: "arjun",
    label: "P2",
    round: 1,
    questionText: "आज रात डकबाट पछाडिका र्याकमा कसरी जानुहुन्छ?",
    answerText: "डकको पर्खालै-पर्खाल रुट बी बाट जान्छु।",
    answerEnglish: "I go via route B, right along the dock wall.",
    viaVoice: false,
    verdicts: understood("डकको पर्खालै-पर्खाल रुट बी"),
  },
  {
    workerKey: "arjun",
    label: "P3",
    round: 1,
    questionText: "तपाईंले निलो ड्रम सार्नुपर्छ। पहिले के लगाउनुहुन्छ?",
    answerText: "रिसाव भयो भने मात्र पन्जा लगाउँछु।",
    answerEnglish: "I wear gloves only if there is a leak.",
    viaVoice: false,
    verdicts: bothUnclear(
      "रिसाव भयो भने मात्र पन्जा",
      "Thinks gloves are only for a spill, not for handling the drum.",
    ),
  },
  {
    workerKey: "arjun",
    label: "P3",
    round: 2,
    questionText: "निलो ड्रम सार्नु अघि तपाईं के लगाउनुहुन्छ?",
    answerText: "ड्रम छुनुअघि नाइट्राइल पन्जा र चस्मा लगाउँछु।",
    answerEnglish: "Before touching the drum I wear nitrile gloves and goggles.",
    viaVoice: false,
    verdicts: understood("नाइट्राइल पन्जा र चस्मा", 0.96, 0.94),
  },
  {
    workerKey: "arjun",
    label: "P4",
    round: 1,
    questionText: "ड्रमबाट तरल पदार्थ चुहिरहेको देख्नुभयो। पहिलो काम के गर्नुहुन्छ?",
    answerText: "पहिले सुपरभाइजरलाई भन्छु, त्यसपछि मात्र सफा गर्छु।",
    answerEnglish: "First I tell the supervisor, only then do I clean.",
    viaVoice: false,
    verdicts: understood("पहिले सुपरभाइजरलाई भन्छु"),
  },

  // Minh — all understood.
  {
    workerKey: "minh",
    label: "P1",
    round: 1,
    questionText: "Bạn cần một pallet ở lối đi số 4. Bạn làm gì?",
    answerText: "Tôi không vào lối đi số 4 vì nó đóng cả ca.",
    answerEnglish: "I do not enter aisle 4 because it is closed the whole shift.",
    viaVoice: false,
    verdicts: understood("không vào lối đi số 4 vì nó đóng cả ca"),
  },
  {
    workerKey: "minh",
    label: "P2",
    round: 1,
    questionText: "Tối nay bạn đi từ bến tàu đến các kệ phía sau bằng cách nào?",
    answerText: "Tôi đi tuyến B dọc tường bến tàu.",
    answerEnglish: "I take route B along the dock wall.",
    viaVoice: false,
    verdicts: understood("tuyến B dọc tường bến tàu"),
  },
  {
    workerKey: "minh",
    label: "P3",
    round: 1,
    questionText: "Bạn cần di chuyển một thùng phuy màu xanh. Bạn đeo gì trước?",
    answerText: "Tôi đeo găng tay nitrile và kính bảo hộ trước khi chạm vào thùng.",
    answerEnglish: "I wear nitrile gloves and goggles before touching the drum.",
    viaVoice: false,
    verdicts: understood("găng tay nitrile và kính bảo hộ trước khi chạm"),
  },
  {
    workerKey: "minh",
    label: "P4",
    round: 1,
    questionText: "Bạn thấy chất lỏng rò rỉ từ một thùng phuy. Việc đầu tiên bạn làm là gì?",
    answerText: "Tôi báo cho anh Sam trước rồi mới lau.",
    answerEnglish: "I tell Sam first, then I clean.",
    viaVoice: false,
    verdicts: understood("báo cho anh Sam trước"),
  },
] as const;

export type DemoClarification = {
  workerKey: DemoWorkerKey;
  label: DemoPointLabel;
  round: number;
  clarificationNative: string;
  clarificationEnglish: string;
  questionNative: string;
  questionEnglish: string;
};

export const SEED_CLARIFICATIONS: readonly DemoClarification[] = [
  {
    workerKey: "ramon",
    label: "P1",
    round: 2,
    clarificationNative:
      "El pasillo 4 NO está cerca ni abierto: está CERRADO. No entres. Usa la ruta B y avísame si necesitas algo de allí.",
    clarificationEnglish:
      "Aisle 4 is NOT nearby or open: it is CLOSED. Do not enter. Use route B and tell me if you need something from there.",
    questionNative: "Un compañero te pide un palé del pasillo 4. ¿Qué le dices?",
    questionEnglish: "A coworker asks you for a pallet from aisle 4. What do you tell them?",
  },
  {
    workerKey: "arjun",
    label: "P3",
    round: 2,
    clarificationNative:
      "निलो ड्रम छुनुभन्दा अघि नाइट्राइल पन्जा र चस्मा लगाउनुहोस्। रिसाव भएपछि मात्र होइन, सधैं।",
    clarificationEnglish:
      "Before touching a blue drum, wear nitrile gloves and goggles. Not only after a leak — always.",
    questionNative: "निलो ड्रम सार्नु अघि तपाईं के लगाउनुहुन्छ?",
    questionEnglish: "What do you wear before moving a blue drum?",
  },
] as const;

export function demoWorker(key: DemoWorkerKey): DemoWorker {
  const worker = DEMO_WORKERS.find((candidate) => candidate.key === key);
  if (!worker) throw new Error(`Unknown demo worker: ${key}`);
  return worker;
}

export function demoTranslation(
  label: DemoPointLabel,
  languageCode: DemoLanguageCode,
  attempt = 1,
): DemoTranslation {
  const translation = SEED_TRANSLATIONS.find(
    (candidate) =>
      candidate.label === label &&
      candidate.languageCode === languageCode &&
      candidate.attempt === attempt,
  );
  if (!translation) {
    throw new Error(`Missing demo translation ${label}/${languageCode}/${attempt}`);
  }
  return translation;
}

export function demoLanguageName(code: LanguageCode): string {
  return languageByCode(code)?.name ?? code;
}
