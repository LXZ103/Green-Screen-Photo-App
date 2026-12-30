import type { SeedExhibition } from './types'

// Example data. The exhibition is real; the venue, dates, prices, add-ons and programmes here are invented.
const exhibition: SeedExhibition = {
  slug: 'gardening',
  name: 'Gardening',
  short: 'Gardening',
  tagline: {
    en: 'Get your hands in the soil',
    es: 'Mete las manos en la tierra',
  },
  description: {
    en: 'Every garden starts with someone deciding to try. Gardening is a green, unhurried walk through the things that make plants grow: light, water, soil and patience. Look closely at roots and seeds, get your hands dirty, and pick up the small tricks that gardeners pass on to each other.\n\nYou do not need a garden to enjoy it. A windowsill will do, or a single pot by the door. Come with children, grandparents or a friend who kills every houseplant, and go home ready to sow something of your own.',
    es: 'Todo jardín empieza cuando alguien decide intentarlo. Gardening es un paseo verde y sin prisa por lo que hace crecer a las plantas: luz, agua, tierra y paciencia. Mira de cerca raíces y semillas, ensúciate las manos y aprende los pequeños trucos que los jardineros se pasan unos a otros.\n\nNo hace falta tener jardín para disfrutarlo. Basta el borde de una ventana o una sola maceta junto a la puerta. Ven con niños, con abuelos o con ese amigo al que se le mueren todas las plantas, y vuelve a casa con ganas de sembrar algo propio.',
  },
  highlights: [
    { en: 'See what really happens under the soil', es: 'Mira lo que pasa de verdad bajo la tierra' },
    { en: 'Learn to sow, pot on and water with confidence', es: 'Aprende a sembrar, trasplantar y regar con confianza' },
    { en: 'Pick up tips for windowsills, balconies and back gardens', es: 'Llévate consejos para ventanas, balcones y jardines' },
    { en: 'Pose in a grand glasshouse at the green-screen photo booth', es: 'Posa en un gran invernadero en la cabina de fotos' },
  ],
  duration_minutes: 45,
  ages: { en: 'All ages', es: 'Para todas las edades' },
  good_to_know: [
    { en: 'Children under 4 come in free and do not need a ticket.', es: 'Los niños menores de 4 años entran gratis y no necesitan entrada.' },
    {
      en: 'Your ticket is valid once, on any open day of the run. There is no date to choose; just turn up, at the latest one hour before closing.',
      es: 'Tu entrada vale para una visita, cualquier día de apertura de la temporada. No hay que elegir fecha; solo llega, a más tardar una hora antes del cierre.',
    },
    {
      en: 'Wear something you do not mind getting a little soil on. There are aprons and sinks by the potting benches.',
      es: 'Ven con ropa que se pueda ensuciar un poco de tierra. Junto a las mesas de siembra hay delantales y lavamanos.',
    },
    {
      en: 'The hall is step-free, with wide paths for wheelchairs and pushchairs and benches to rest on along the way.',
      es: 'El recinto no tiene escalones, con senderos amplios para sillas de ruedas y cochecitos, y bancas para descansar en el camino.',
    },
  ],
  faq: [
    {
      q: { en: 'Do I need to choose a date?', es: '¿Tengo que elegir una fecha?' },
      a: {
        en: 'No. A Gardening ticket is an open ticket. Buy it now and use it once, on any day we are open during the run.',
        es: 'No. La entrada de Gardening es abierta. Cómprala ahora y úsala una vez, cualquier día que estemos abiertos durante la temporada.',
      },
    },
    {
      q: { en: 'How long is my ticket valid?', es: '¿Hasta cuándo vale mi entrada?' },
      a: {
        en: 'Until the last day of the run. After that it can no longer be used, so do not leave it too late.',
        es: 'Hasta el último día de la temporada. Después ya no se puede usar, así que no lo dejes para el final.',
      },
    },
    {
      q: { en: 'Can I take a plant home?', es: '¿Puedo llevarme una planta a casa?' },
      a: {
        en: 'Yes, if you add the potting bench session to your booking. You pot up a seedling with one of our gardeners and carry it home in a paper sleeve.',
        es: 'Sí, si agregas la sesión en la mesa de siembra a tu reserva. Trasplantas una plántula con uno de nuestros jardineros y te la llevas a casa en una funda de papel.',
      },
    },
  ],
  art: { hero: 'glasshouse.jpg', card: 'walled-garden.jpg', tall: 'glasshouse.jpg', voucher: 'glasshouse.jpg' },
  tint: '#27261f',
  venue: {
    name: 'Bobbin Yard Exhibition Hall',
    city: 'Manchester',
    region: 'England',
    country: 'GB',
    address: 'Ancoats, Manchester',
    timezone: 'Europe/London',
    currency: 'GBP',
    locale: 'en',
    tax: { mode: 'included', rate_bps: 2000, label: { en: 'VAT', es: 'IVA' } },
  },
  run: {
    starts_in_days: -26,
    length_days: 180,
    weekly: {
      mon: [],
      tue: [['10:00', '17:00']],
      wed: [['10:00', '17:00']],
      thu: [['10:00', '17:00']],
      fri: [['10:00', '20:00']],
      sat: [['10:00', '20:00']],
      sun: [['11:00', '17:00']],
    },
    slot_minutes: 30,
    slot_capacity: 60,
    last_entry_minutes: 60,
    open_capacity: 20000,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'open',
      price: 1200,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'open',
      price: 800,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'Desde los 65 años' },
      access: 'open',
      price: 1000,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: { en: 'Four people, with one or two adults', es: 'Cuatro personas, con uno o dos adultos' },
      access: 'open',
      price: 3800,
      admits: 4,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Come any day, any time, and go straight to the front of the queue. No date to choose.',
        es: 'Ven cualquier día, a cualquier hora, y pasa directo al frente de la fila. Sin elegir fecha.',
      },
      access: 'open',
      price: 2000,
      admits: 1,
      includes: ['photo-glasshouse'],
    },
  ],
  addons: [
    {
      code: 'photo-glasshouse',
      kind: 'photo_package',
      name: { en: 'Glasshouse portrait', es: 'Retrato en el invernadero' },
      description: {
        en: 'One green-screen photo among the palms and ferns of a grand glasshouse. One print to take home and a digital copy by email.',
        es: 'Una foto con pantalla verde entre las palmeras y los helechos de un gran invernadero. Una impresión para llevar y una copia digital por correo.',
      },
      price: 700,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photo-garden-album',
      kind: 'photo_package',
      name: { en: 'Garden album photo set', es: 'Set de fotos para el álbum del jardín' },
      description: {
        en: 'Three prints for the mantelpiece: in the glasshouse, in the walled kitchen garden, or a mix of the two. Every photo is also sent to your email.',
        es: 'Tres impresiones para enmarcar: en el invernadero, en el huerto amurallado o una combinación de los dos. Todas las fotos llegan también a tu correo.',
      },
      price: 1500,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'potting-bench',
      kind: 'experience',
      name: { en: 'Potting bench session', es: 'Sesión en la mesa de siembra' },
      description: {
        en: 'Fifteen minutes with one of our gardeners. Pot up a seedling, learn how to keep it alive, and take it home in a paper sleeve.',
        es: 'Quince minutos con uno de nuestros jardineros. Trasplanta una plántula, aprende a mantenerla viva y llévatela a casa en una funda de papel.',
      },
      price: 450,
    },
    {
      code: 'seed-trio',
      kind: 'souvenir',
      name: { en: 'Three packets of seeds', es: 'Tres sobres de semillas' },
      description: {
        en: 'Easy growers for beginners: a salad leaf, a herb and a flower for the bees, with sowing notes for each month.',
        es: 'Cultivos fáciles para principiantes: una hoja para ensalada, una hierba aromática y una flor para las abejas, con notas de siembra para cada mes.',
      },
      price: 500,
    },
  ],
  promos: [
    { code: 'SEEDLING10', label: { en: 'Seedling offer', es: 'Oferta de la plántula' }, kind: 'percent', value: 10 },
    { code: 'TROWEL200', label: { en: 'Trowel saver', es: 'Descuento del jardinero' }, kind: 'amount', value: 200 },
  ],
  programmes: [
    {
      code: 'garden-lab',
      kind: 'school',
      name: { en: 'Sow, measure, grow: a garden lab for classes', es: 'Sembrar, medir, crecer: laboratorio de jardín para clases' },
      description: {
        en: 'Your class sows seeds, labels the trays and sets up a fair test to carry on back at school. Pupils look at roots, leaves and pollinators up close. Links to science, maths and art.',
        es: 'La clase siembra semillas, rotula las bandejas y prepara un experimento para continuar en la escuela. Los alumnos observan de cerca raíces, hojas y polinizadores. Se relaciona con ciencias, matemáticas y arte.',
      },
      price_per_head: 600,
      min_size: 15,
    },
    {
      code: 'garden-club',
      kind: 'group',
      name: { en: 'Garden club outing', es: 'Salida del club de jardinería' },
      description: {
        en: 'For allotment societies, garden clubs, work teams and green-fingered birthdays. Visit together, swap advice and put your questions to our gardeners.',
        es: 'Para clubes de jardinería, huertos comunitarios, equipos de trabajo y cumpleaños con buena mano para las plantas. Visiten juntos, intercambien consejos y hagan sus preguntas a nuestros jardineros.',
      },
      price_per_head: 950,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A gift that grows', es: 'Un regalo que crece' },
    blurb: {
      en: 'For the keen gardener, or the one who keeps saying they would love to start. They can use it whenever the mood takes them.',
      es: 'Para quien ya cultiva con pasión, o para quien siempre dice que le encantaría empezar. Puede usarlo cuando tenga ganas.',
    },
    amounts: [1500, 2500, 4000, 5000],
  },
}

export default exhibition
