import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'da-vinci',
  name: 'DaVinci The Exhibition',
  short: 'DaVinci',
  tagline: {
    en: 'Step inside the mind of Leonardo da Vinci',
    es: 'Entra en la mente de Leonardo da Vinci',
  },
  description: {
    en:
      'Leonardo da Vinci filled his notebooks with flying machines, bridges, gears and studies of the human body. DaVinci The Exhibition lifts those pages off the paper, so you can see how one restless mind moved between art, science and invention.' +
      '\n\n' +
      'Walk among machines he imagined five centuries ago, follow his studies of flight, water and anatomy, and notice how the same sharp eye shaped his paintings. You do not need to know any art history. Curiosity is enough.',
    es:
      'Leonardo da Vinci llenó sus cuadernos de máquinas voladoras, puentes, engranajes y estudios del cuerpo humano. DaVinci The Exhibition saca esas páginas del papel para que veas cómo una mente inquieta pasaba del arte a la ciencia y a la invención.' +
      '\n\n' +
      'Camina entre máquinas que imaginó hace cinco siglos, sigue sus estudios sobre el vuelo, el agua y la anatomía, y descubre cómo esa misma mirada aguda dio forma a sus pinturas. No hace falta saber de historia del arte. Basta con tener curiosidad.',
  },
  highlights: [
    {
      en: "Machines from Leonardo's notebooks, built as models to walk around",
      es: 'Las máquinas que Leonardo dibujó, convertidas en modelos',
    },
    {
      en: 'His studies of flight, water, light and the human body',
      es: 'Sus estudios sobre el vuelo, el agua, la luz y el cuerpo humano',
    },
    {
      en: 'The thinking behind his best-known paintings',
      es: 'Las ideas detrás de sus pinturas más conocidas',
    },
    {
      en: "A portrait in Leonardo's workshop in the green-screen photo booth",
      es: 'Un retrato en el taller de Leonardo, en la cabina de fotos',
    },
  ],
  duration_minutes: 75,
  ages: { en: 'Best for ages 8 and up', es: 'Ideal a partir de los 8 años' },
  good_to_know: [
    {
      en: 'With a timed ticket, please arrive 10 minutes before your entry time. A flex ticket is good at any time on any day we are open.',
      es: 'Con un boleto con hora, llega 10 minutos antes de tu hora de entrada. El boleto flexible vale a cualquier hora, cualquier día que estemos abiertos.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan boleto.',
    },
    {
      en: 'Photos are welcome, without flash. Please leave tripods at home.',
      es: 'Puedes tomar fotos, sin flash. Por favor, deja el trípode en casa.',
    },
    {
      en: 'Large bags go in the free cloakroom. The galleries are step-free, with a lift between floors.',
      es: 'Los bolsos grandes se dejan en el guardarropa gratuito. Las salas son accesibles, sin escalones, y hay un ascensor entre los pisos.',
    },
  ],
  faq: [
    {
      q: { en: 'What is the flex ticket?', es: '¿Qué es el boleto flexible?' },
      a: {
        en: 'It is a ticket with no date or time. Come on any day we are open, whenever it suits you. It costs a little more than a timed ticket.',
        es: 'Es un boleto sin fecha ni hora. Ven cualquier día que estemos abiertos, cuando mejor te convenga. Cuesta un poco más que un boleto con hora.',
      },
    },
    {
      q: { en: 'Why do weekends cost more?', es: '¿Por qué cuesta más el fin de semana?' },
      a: {
        en: 'Saturdays and Sundays are the busiest days. On weekdays the tickets cost less and the galleries are quieter.',
        es: 'Los sábados y domingos son los días con más visitantes. Entre semana los boletos cuestan menos y las salas están más tranquilas.',
      },
    },
    {
      q: { en: 'Do prices include tax and fees?', es: '¿Los precios incluyen impuestos y cargos?' },
      a: {
        en: 'Yes. The price you see is the price you pay. Tax and the booking fee are already included.',
        es: 'Sí. El precio que ves es el que pagas. Los impuestos y el cargo por servicio ya están incluidos.',
      },
    },
  ],
  art: {
    hero: 'workshop.jpg',
    card: 'flying-machine.jpg',
    tall: 'workshop.jpg',
    voucher: 'workshop.jpg',
  },
  tint: '#241d17',
  venue: {
    name: 'Quayside Exhibition Pavilion',
    city: 'Paris',
    country: 'FR',
    address: 'Bercy, Paris',
    timezone: 'Europe/Paris',
    currency: 'EUR',
    locale: 'en',
    tax: { mode: 'included', rate_bps: 1000, label: { en: 'VAT', es: 'IVA' } },
  },
  run: {
    starts_in_days: -12,
    length_days: 182,
    weekly: {
      mon: [],
      tue: [['10:00', '18:00']],
      wed: [['10:00', '18:00']],
      thu: [['10:00', '18:00']],
      fri: [['10:00', '21:00']],
      sat: [['10:00', '21:00']],
      sun: [['10:00', '18:00']],
    },
    slot_minutes: 20,
    slot_capacity: 45,
    last_entry_minutes: 60,
    open_capacity: 4000,
    fee: { per_ticket: 100, display: 'included' },
    reschedule_cutoff_hours: 24,
    peak_days: [26, 27, 28, 54],
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'timed',
      price: 1900,
      weekend: 2200,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 1300,
      weekend: 1500,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 1600,
      weekend: 1900,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 1500,
      weekend: 1800,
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
      price: 6100,
      weekend: 7000,
      admits: 4,
    },
    {
      code: 'flex',
      name: { en: 'Flex ticket', es: 'Boleto flexible' },
      description: {
        en: 'Come any day we are open, at any time. No date to choose.',
        es: 'Ven cualquier día que estemos abiertos, a cualquier hora. Sin elegir fecha.',
      },
      access: 'open',
      price: 2800,
      admits: 1,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Come any day, any time, and go straight to the front of the line. No date to choose.',
        es: 'Ven cualquier día, a cualquier hora, y pasa directo al frente de la fila. Sin elegir fecha.',
      },
      access: 'open',
      price: 3800,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'The workshop portrait', es: 'Retrato en el taller' },
      description: {
        en: 'One green-screen photo at our booth, in a Renaissance workshop with a glider hanging from the beams. You get one print and a digital copy by email. You can choose the flying machine on its hillside instead.',
        es: 'Una foto con pantalla verde en nuestra cabina, en un taller renacentista con un planeador colgado de las vigas. Recibes una impresión y una copia digital por correo electrónico. Si prefieres, elige la máquina voladora en la colina.',
      },
      price: 900,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: "Inventor's photo set", es: 'Set de fotos del inventor' },
      description: {
        en: 'Three prints to share with family or friends, in the workshop, beside the flying machine or both, plus the digital copies by email.',
        es: 'Tres impresiones para compartir con familia o amigos, en el taller, junto a la máquina voladora o en ambos, y las copias digitales por correo electrónico.',
      },
      price: 2000,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'Notebook audio guide', es: 'Audioguía de los cuadernos' },
      description: {
        en: 'A guided walk through the galleries that explains what Leonardo was trying to solve with each idea. It plays on your own phone, so bring headphones.',
        es: 'Un recorrido guiado por las salas que explica qué quería resolver Leonardo con cada idea. Se escucha en tu propio celular. Trae audífonos.',
      },
      price: 500,
    },
    {
      code: 'keepsake',
      kind: 'souvenir',
      name: { en: 'Mirror-writing sketchbook', es: 'Cuaderno de escritura en espejo' },
      description: {
        en: 'A cloth-bound sketchbook with a small mirror inside the cover, for trying the right-to-left handwriting Leonardo used. Pick it up at the shop on your way out.',
        es: 'Un cuaderno forrado en tela, con un pequeño espejo en el interior de la tapa, para probar la escritura de derecha a izquierda que usaba Leonardo. Recógelo en la tienda a la salida.',
      },
      price: 1200,
    },
  ],
  promos: [
    {
      code: 'CODEX10',
      label: { en: 'Codex offer', es: 'Oferta del códice' },
      kind: 'percent',
      value: 10,
    },
    {
      code: 'INVENTOR4',
      label: { en: 'Inventor saver', es: 'Descuento del inventor' },
      kind: 'amount',
      value: 400,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Sketch like Leonardo', es: 'Dibuja como Leonardo' },
      description: {
        en: 'Each student picks one machine, sketches how it works and explains it to the class. The visit fits well with art, maths, physics and history, and includes a sketching sheet for every student.',
        es: 'Cada estudiante elige una máquina, dibuja cómo funciona y se la explica al grupo. La visita encaja con arte, matemáticas, física e historia, e incluye una hoja de dibujo para cada estudiante.',
      },
      price_per_head: 1100,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Renaissance evening', es: 'Velada renacentista' },
      description: {
        en: 'A shared entry time on a Friday or Saturday evening for your club, company or celebration, with a welcome from our team and an introduction to the galleries.',
        es: 'Una hora de entrada compartida un viernes o sábado por la noche para tu club, empresa o celebración, con una bienvenida de nuestro equipo y una presentación de las salas.',
      },
      price_per_head: 1600,
      min_size: 12,
    },
  ],
  voucher: {
    title: { en: 'A day with Leonardo', es: 'Un día con Leonardo' },
    blurb: {
      en: 'For the curious person in your life. They choose the day and bring the questions.',
      es: 'Para esa persona curiosa que conoces. Quien lo recibe elige el día y trae las preguntas.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
