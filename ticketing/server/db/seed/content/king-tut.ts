import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
// This venue's store opens in Spanish, so the Spanish here is Spain's: fotomatón, auriculares, taquilla.
const exhibition: SeedExhibition = {
  slug: 'king-tut',
  name: "Discovering King Tut's Tomb",
  short: 'King Tut',
  tagline: {
    en: 'Open the door to the tomb of Tutankhamun',
    es: 'Abre la puerta de la tumba de Tutankamón',
  },
  description: {
    en:
      'In 1922, a sealed doorway in the Valley of the Kings opened onto the tomb of Tutankhamun. This exhibition lets you follow that discovery step by step: through the doorway, into the antechamber and on to the burial chamber of the boy king.' +
      '\n\n' +
      'Along the way you learn how the ancient Egyptians prepared a pharaoh for the next life, and why this small tomb became so well known. Allow a little over an hour, then pose among the treasures of the antechamber at our green screen.',
    es:
      'En 1922, una puerta sellada en el Valle de los Reyes dio paso a la tumba de Tutankamón. Esta exposición te invita a seguir aquel hallazgo paso a paso: cruzar la puerta, entrar en la antecámara y llegar a la cámara funeraria del faraón niño.' +
      '\n\n' +
      'Por el camino descubres cómo preparaban los antiguos egipcios a un faraón para la otra vida y por qué esta pequeña tumba se hizo tan famosa. Reserva algo más de una hora y, al final, posa entre los tesoros de la antecámara en nuestro croma.',
  },
  highlights: [
    {
      en: 'Follow the discovery of the tomb, step by step',
      es: 'Sigue el hallazgo de la tumba, paso a paso',
    },
    {
      en: 'Explore the tomb, from the antechamber to the burial chamber',
      es: 'Recorre la tumba, de la antecámara a la cámara funeraria',
    },
    {
      en: 'Learn how a pharaoh was prepared for the next life',
      es: 'Descubre cómo se preparaba a un faraón para la otra vida',
    },
    {
      en: 'Pose among the treasures at the green-screen photo booth',
      es: 'Posa entre los tesoros en nuestro fotomatón con croma',
    },
  ],
  duration_minutes: 75,
  ages: { en: 'Best for ages 6 and up', es: 'Ideal a partir de los 6 años' },
  good_to_know: [
    {
      en: 'Please arrive 10 minutes before your entry time, with your ticket ready on your phone.',
      es: 'Llega 10 minutos antes de tu hora de acceso, con la entrada lista en el teléfono.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan entrada.',
    },
    {
      en: 'Backpacks and large bags go in the free lockers by the door.',
      es: 'Las mochilas y los bolsos grandes se dejan en la consigna gratuita, junto a la puerta.',
    },
    {
      en: 'The whole route is step-free. Photos are welcome, without flash.',
      es: 'Todo el recorrido es accesible, sin escalones. Puedes hacer fotos, sin flash.',
    },
  ],
  faq: [
    {
      q: { en: 'What is the flex ticket?', es: '¿Qué es la entrada flexible?' },
      a: {
        en: 'It is a ticket with no date or time. Come on any day we are open and walk in when it suits you.',
        es: 'Es una entrada sin fecha ni hora. Ven cualquier día que estemos abiertos y entra cuando mejor te venga.',
      },
    },
    {
      q: { en: 'Can I change my date or time?', es: '¿Puedo cambiar la fecha o la hora?' },
      a: {
        en: 'Yes. You can move a timed ticket yourself up to 24 hours before your entry time. After that, ask at the box office.',
        es: 'Sí. Puedes cambiar tú mismo una entrada con hora hasta 24 horas antes de tu hora de acceso. Después, pregunta en taquilla.',
      },
    },
    {
      q: {
        en: 'Do prices include tax and fees?',
        es: '¿Los precios incluyen impuestos y gastos de gestión?',
      },
      a: {
        en: 'Yes. The price you see is the price you pay. Tax is included and there is no booking fee.',
        es: 'Sí. El precio que ves es el que pagas. Los impuestos están incluidos y no hay gastos de gestión.',
      },
    },
  ],
  art: {
    hero: 'antechamber.jpg',
    card: 'burial-chamber.jpg',
    tall: 'antechamber.jpg',
    voucher: 'valley-of-the-kings.jpg',
  },
  tint: '#2f261c',
  venue: {
    name: 'Pabellón de los Vencejos',
    city: 'Madrid',
    country: 'ES',
    address: 'Arganzuela, Madrid',
    timezone: 'Europe/Madrid',
    currency: 'EUR',
    locale: 'es',
    tax: { mode: 'included', rate_bps: 1000, label: { en: 'VAT', es: 'IVA' } },
  },
  run: {
    starts_in_days: -8,
    length_days: 160,
    weekly: {
      mon: [],
      tue: [['10:00', '20:00']],
      wed: [['10:00', '20:00']],
      thu: [['10:00', '20:00']],
      fri: [['10:00', '21:00']],
      sat: [['10:00', '21:00']],
      sun: [['10:00', '20:00']],
    },
    slot_minutes: 20,
    slot_capacity: 45,
    last_entry_minutes: 60,
    open_capacity: 2500,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
    // Counted from the first day, in pairs, so at least one day of each pair is an open day whenever the examples are loaded.
    peak_days: [13, 14, 41, 42],
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'timed',
      price: 1890,
      weekend: 2190,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Infantil' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 1290,
      weekend: 1490,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Sénior' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 1690,
      weekend: 1990,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con carné de estudiante en vigor' },
      access: 'timed',
      price: 1590,
      weekend: 1890,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: {
        en: 'Four people: at least one child and no more than two adults',
        es: 'Cuatro personas: al menos un niño y no más de dos adultos',
      },
      access: 'timed',
      price: 5990,
      weekend: 6990,
      admits: 4,
    },
    {
      code: 'flex',
      name: { en: 'Flex ticket', es: 'Entrada flexible' },
      description: {
        en: 'Come any day, any time. No date to choose.',
        es: 'Ven cualquier día, a cualquier hora. Sin elegir fecha.',
      },
      access: 'open',
      price: 2790,
      admits: 1,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Come any day, any time, and go straight to the front of the line. No date to choose.',
        es: 'Ven cualquier día, a cualquier hora, y pasa directo al principio de la cola. Sin elegir fecha.',
      },
      access: 'open',
      price: 3790,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Antechamber portrait', es: 'Retrato en la antecámara' },
      description: {
        en: 'One green-screen photo at our booth. You get one print and a digital copy by email. Choose the antechamber or any other backdrop.',
        es: 'Una foto con croma en nuestro fotomatón. Te llevas una copia impresa y recibes la copia digital por correo electrónico. Elige la antecámara o cualquier otro fondo.',
      },
      price: 900,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Pharaoh photo set', es: 'Pack de fotos del faraón' },
      description: {
        en: 'Three prints on the backdrops you like best, from the burial chamber to the Valley of the Kings, plus the digital copies by email.',
        es: 'Tres copias impresas con los fondos que más te gusten, de la cámara funeraria al Valle de los Reyes, y las copias digitales por correo electrónico.',
      },
      price: 2000,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'The day of the discovery audio guide', es: 'Audioguía El día del hallazgo' },
      description: {
        en: 'The story of the discovery, room by room, on your own phone. Bring headphones.',
        es: 'La historia del hallazgo, sala a sala, en tu propio teléfono. Trae auriculares.',
      },
      price: 400,
    },
    {
      code: 'keepsake',
      kind: 'souvenir',
      name: { en: 'Your name in hieroglyphs', es: 'Tu nombre en jeroglíficos' },
      description: {
        en: 'A bookmark printed with your name in hieroglyphs, inside a royal cartouche. Pick it up at the shop.',
        es: 'Un marcapáginas con tu nombre en jeroglíficos, dentro de un cartucho real. Recógelo en la tienda.',
      },
      price: 500,
    },
  ],
  promos: [
    {
      code: 'FARAON10',
      label: { en: 'Pharaoh offer', es: 'Oferta del faraón' },
      kind: 'percent',
      value: 10,
    },
    {
      code: 'TUTANKAMON3',
      label: { en: 'Boy king saver', es: 'Descuento del faraón niño' },
      kind: 'amount',
      value: 300,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Decode the tomb', es: 'Descifra la tumba' },
      description: {
        en: 'Your class works as a team of archaeologists. Students sketch what they find, decode simple hieroglyphs and work out who was buried here. It links to history, art and maths.',
        es: 'La clase trabaja como un equipo de arqueología. El alumnado dibuja lo que encuentra, descifra jeroglíficos sencillos y deduce quién fue enterrado aquí. Enlaza con Historia, Plástica y Matemáticas.',
      },
      price_per_head: 800,
      min_size: 20,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Group expedition', es: 'Expedición en grupo' },
      description: {
        en: 'A shared entry time for associations, companies and birthdays, with a short welcome from one of our guides before you enter the tomb.',
        es: 'Una hora de acceso compartida para asociaciones, empresas y cumpleaños, con una breve bienvenida de uno de nuestros guías antes de entrar en la tumba.',
      },
      price_per_head: 1500,
      min_size: 12,
    },
  ],
  voucher: {
    title: { en: 'A journey to the Valley of the Kings', es: 'Un viaje al Valle de los Reyes' },
    blurb: {
      en: 'Give an afternoon in ancient Egypt. They choose the day; the tomb is waiting.',
      es: 'Regala una tarde en el antiguo Egipto. Quien lo recibe elige el día; la tumba espera.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
