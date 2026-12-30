import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'real-bodies',
  name: 'Real Bodies',
  short: 'Real Bodies',
  tagline: {
    en: 'A respectful look at the human body, inside and out',
    es: 'Una mirada respetuosa al interior del cuerpo humano',
  },
  description: {
    en:
      'Real Bodies is an educational exhibition about the human body. It shows real human anatomy, carefully preserved, so that visitors can see how bones, muscles, organs and nerves fit together and work as one. It is a view usually reserved for students of medicine.' +
      '\n\n' +
      'The tone is calm and respectful throughout. Some guests find the visit moving, and it may not suit every visitor. Take your time, read at your own pace, and step outside for a pause whenever you need one. Parents and guardians know best whether it is right for their children.',
    es:
      'Real Bodies es una exposición educativa sobre el cuerpo humano. Muestra anatomía humana real, conservada con cuidado, para que los visitantes vean cómo los huesos, los músculos, los órganos y los nervios encajan y trabajan como un todo. Es una mirada que suele estar reservada a quienes estudian medicina.' +
      '\n\n' +
      'El tono es sereno y respetuoso de principio a fin. A algunas personas la visita las conmueve, y puede no ser adecuada para todos. Tómate tu tiempo, lee a tu ritmo y sal a hacer una pausa cuando lo necesites. Madres, padres y tutores son quienes mejor saben si es apropiada para sus hijos.',
  },
  highlights: [
    {
      en: 'Real human anatomy, preserved for study and shown with care',
      es: 'Anatomía humana real, conservada y expuesta con respeto',
    },
    {
      en: 'How the systems of the body work together',
      es: 'Cómo trabajan juntos los sistemas del cuerpo',
    },
    {
      en: 'A closer understanding of your own body and health',
      es: 'Una comprensión más cercana de tu propio cuerpo y tu salud',
    },
    {
      en: 'A portrait in a classic anatomy theatre at the photo booth',
      es: 'Un retrato en un teatro anatómico clásico, en la cabina de fotos',
    },
  ],
  duration_minutes: 75,
  ages: { en: 'Best for ages 10 and up', es: 'Ideal a partir de los 10 años' },
  good_to_know: [
    {
      en: 'This exhibition shows real human bodies and organs. It may not suit every visitor, and adults should decide for the children in their care.',
      es: 'Esta exposición muestra cuerpos y órganos humanos reales. Puede no ser adecuada para todos, y los adultos deben decidir por los niños a su cargo.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket. Children aged 12 and under must come with an adult.',
      es: 'Los menores de 4 años entran gratis y no necesitan entrada. Los niños de 12 años o menos deben venir con un adulto.',
    },
    {
      en: 'Out of respect, please do not take photos or video in the galleries. The photo booth is in the lobby.',
      es: 'Por respeto, no tomes fotos ni videos en las salas. La cabina de fotos está en el vestíbulo.',
    },
    {
      en: 'The route is step-free, with seats in every gallery. Staff are nearby if you would like to step out.',
      es: 'El recorrido es accesible, sin escalones, y hay asientos en todas las salas. El personal está cerca si quieres salir un momento.',
    },
  ],
  faq: [
    {
      q: { en: 'Are the bodies real?', es: '¿Los cuerpos son reales?' },
      a: {
        en: 'Yes. The exhibition shows real human bodies and organs, preserved so they can be studied. They are presented with care, for learning.',
        es: 'Sí. La exposición muestra cuerpos y órganos humanos reales, conservados para que puedan estudiarse. Se presentan con cuidado y con fines educativos.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reserva?' },
      a: {
        en: 'Yes, with our help. Ask our box office team and they will move a timed ticket for you. If your plans may change, the flex ticket lets you come any day.',
        es: 'Sí, con nuestra ayuda. Pide al equipo de taquilla que cambie tu entrada con hora. Si tus planes pueden cambiar, la entrada flexible te deja venir cualquier día.',
      },
    },
    {
      q: { en: 'Why is the total higher than the ticket price?', es: '¿Por qué el total es mayor que el precio de la entrada?' },
      a: {
        en: 'A booking fee for each ticket and the live entertainment tax are added at checkout. You always see the full total before you pay.',
        es: 'Al pagar se suman los gastos de gestión de cada entrada y el impuesto al entretenimiento en vivo. Siempre ves el total completo antes de pagar.',
      },
    },
  ],
  art: {
    hero: 'anatomy-theatre.jpg',
    card: 'anatomy-theatre.jpg',
    tall: 'anatomy-theatre.jpg',
    voucher: 'anatomy-theatre.jpg',
  },
  tint: '#1b120d',
  venue: {
    name: 'Desert Lantern Exhibition Hall',
    city: 'Las Vegas',
    region: 'Nevada',
    country: 'US',
    address: 'Arts District, Las Vegas',
    timezone: 'America/Los_Angeles',
    currency: 'USD',
    locale: 'en',
    tax: {
      mode: 'added',
      rate_bps: 900,
      label: { en: 'live entertainment tax', es: 'impuesto al entretenimiento en vivo' },
    },
  },
  run: {
    starts_in_days: -19,
    length_days: 196,
    weekly: {
      mon: [['10:00', '20:00']],
      tue: [['10:00', '20:00']],
      wed: [['10:00', '20:00']],
      thu: [['10:00', '20:00']],
      fri: [['10:00', '21:00']],
      sat: [['10:00', '21:00']],
      sun: [['10:00', '20:00']],
    },
    slot_minutes: 30,
    slot_capacity: 60,
    last_entry_minutes: 60,
    open_capacity: 6000,
    fee: { per_ticket: 300, display: 'added' },
    reschedule_cutoff_hours: null,
    peak_days: [24, 25, 26, 45],
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'timed',
      price: 3200,
      weekend: 3600,
      peak: 3900,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12, with an adult', es: 'De 4 a 12 años, con un adulto' },
      access: 'timed',
      price: 2200,
      weekend: 2500,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 2800,
      weekend: 3200,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 2700,
      weekend: 3100,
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
      price: 10200,
      weekend: 11500,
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
      price: 4700,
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
      price: 6400,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Anatomy theatre portrait', es: 'Retrato en el teatro anatómico' },
      description: {
        en: 'One green-screen photo at our booth, in a wood-paneled anatomy theatre, the kind of room where medicine was once taught. You get one print and a digital copy by email.',
        es: 'Una foto con pantalla verde en nuestra cabina, en un teatro anatómico revestido de madera, como las salas donde antes se enseñaba medicina. Recibes una impresión y una copia digital por correo electrónico.',
      },
      price: 1500,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Study group photo set', es: 'Set de fotos Grupo de estudio' },
      description: {
        en: 'Three prints in the anatomy theatre, for you or for everyone in your party, plus the digital copies by email.',
        es: 'Tres impresiones en el teatro anatómico, para ti o para todas las personas de tu grupo, y las copias digitales por correo electrónico.',
      },
      price: 3500,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'Anatomy audio guide', es: 'Audioguía de anatomía' },
      description: {
        en: 'Plain-language commentary for each gallery, explaining what you are looking at and how it works. It plays on your own phone, so bring headphones.',
        es: 'Comentarios en lenguaje sencillo para cada sala, que explican lo que estás viendo y cómo funciona. Se escucha en tu propio teléfono. Trae audífonos.',
      },
      price: 800,
    },
  ],
  promos: [
    {
      code: 'ANATOMY10',
      label: { en: 'Anatomy offer', es: 'Oferta de anatomía' },
      kind: 'percent',
      value: 10,
    },
    {
      code: 'HEARTBEAT5',
      label: { en: 'Heartbeat saver', es: 'Descuento latido' },
      kind: 'amount',
      value: 500,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Study the body systems', es: 'Estudia los sistemas del cuerpo' },
      description: {
        en: 'Each student follows one body system through the galleries, takes notes and sketches what they see. It suits middle and high school classes and fits well with biology and health. Teachers get a guide before the visit.',
        es: 'Cada estudiante sigue un sistema del cuerpo por las salas, toma notas y dibuja lo que observa. Está pensado para grupos de secundaria y bachillerato, y encaja con biología y salud. Los docentes reciben una guía antes de la visita.',
      },
      price_per_head: 1800,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Guided anatomy visit', es: 'Visita guiada de anatomía' },
      description: {
        en: 'A shared entry time for health and fitness professionals, students, clubs and companies, with a guide from our team to introduce each gallery.',
        es: 'Una hora de entrada compartida para profesionales de la salud y el deporte, estudiantes, clubes y empresas, con un guía de nuestro equipo que presenta cada sala.',
      },
      price_per_head: 2700,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A closer look at being human', es: 'Una mirada más cercana al ser humano' },
    blurb: {
      en: 'A thoughtful gift for a curious mind. They choose the day and take their time.',
      es: 'Un regalo pensado para una mente curiosa. Quien lo recibe elige el día y lo recorre con calma.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
