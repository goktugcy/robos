import i18n from './i18n'

// The 80 names the bundled model knows, services/ai/coco.txt, in Turkish. The worker, the filter
// and the rules keep the model's own English names; a detector of the user's own keeps its names.
const turkish: Record<string, string> = {
  person: 'insan',
  bicycle: 'bisiklet',
  car: 'araba',
  motorcycle: 'motosiklet',
  airplane: 'uçak',
  bus: 'otobüs',
  train: 'tren',
  truck: 'kamyon',
  boat: 'tekne',
  'traffic light': 'trafik ışığı',
  'fire hydrant': 'yangın musluğu',
  'stop sign': 'dur tabelası',
  'parking meter': 'parkmetre',
  bench: 'bank',
  bird: 'kuş',
  cat: 'kedi',
  dog: 'köpek',
  horse: 'at',
  sheep: 'koyun',
  cow: 'inek',
  elephant: 'fil',
  bear: 'ayı',
  zebra: 'zebra',
  giraffe: 'zürafa',
  backpack: 'sırt çantası',
  umbrella: 'şemsiye',
  handbag: 'el çantası',
  tie: 'kravat',
  suitcase: 'bavul',
  frisbee: 'frizbi',
  skis: 'kayak',
  snowboard: 'kar kayağı',
  'sports ball': 'top',
  kite: 'uçurtma',
  'baseball bat': 'beyzbol sopası',
  'baseball glove': 'beyzbol eldiveni',
  skateboard: 'kaykay',
  surfboard: 'sörf tahtası',
  'tennis racket': 'tenis raketi',
  bottle: 'şişe',
  'wine glass': 'kadeh',
  cup: 'bardak',
  fork: 'çatal',
  knife: 'bıçak',
  spoon: 'kaşık',
  bowl: 'kase',
  banana: 'muz',
  apple: 'elma',
  sandwich: 'sandviç',
  orange: 'portakal',
  broccoli: 'brokoli',
  carrot: 'havuç',
  'hot dog': 'sosisli',
  pizza: 'pizza',
  donut: 'donut',
  cake: 'pasta',
  chair: 'sandalye',
  couch: 'kanepe',
  'potted plant': 'saksı bitkisi',
  bed: 'yatak',
  'dining table': 'yemek masası',
  toilet: 'klozet',
  tv: 'televizyon',
  laptop: 'dizüstü bilgisayar',
  mouse: 'fare',
  remote: 'kumanda',
  keyboard: 'klavye',
  'cell phone': 'cep telefonu',
  microwave: 'mikrodalga',
  oven: 'fırın',
  toaster: 'ekmek kızartma makinesi',
  sink: 'lavabo',
  refrigerator: 'buzdolabı',
  book: 'kitap',
  clock: 'saat',
  vase: 'vazo',
  scissors: 'makas',
  'teddy bear': 'oyuncak ayı',
  'hair drier': 'saç kurutma makinesi',
  toothbrush: 'diş fırçası',
}
const english = new Map(Object.entries(turkish).map(([name, own]) => [own, name]))

export const labelName = (label: string) =>
  (i18n.language === 'tr' &&
    Object.hasOwn(turkish, label.toLowerCase()) &&
    turkish[label.toLowerCase()]) ||
  label

// A name as typed, in either language, as the model's own.
export function labelOf(text: string) {
  const name = text.trim()
  return english.get(name.toLocaleLowerCase('tr')) ?? name.toLowerCase()
}
