import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'science-fiction',
  name: 'Science Fiction, Science Future',
  short: 'Science Fiction',
  tagline: {
    en: "Where today's science meets tomorrow's stories",
    es: 'La ciencia de hoy y las historias del mañana',
  },
  description: {
    en:
      'Robots, holograms, cloaks that make things vanish. Many ideas that began in stories are now being tested in real labs. Science Fiction, Science Future looks at how imagination and research feed each other, and where the two might take us next.' +
      '\n\n' +
      'Find out which inventions already work, which are close and which are still a dream, then decide what you would want in your own home. It is a visit for families, for fans of a good story and for anyone who wonders what comes after tomorrow.',
    es:
      'Robots, hologramas, capas que vuelven invisibles las cosas. Muchas ideas que nacieron en los cuentos hoy se ponen a prueba en laboratorios de verdad. Science Fiction, Science Future muestra cómo la imaginación y la investigación se alimentan entre sí, y adónde podrían llevarnos.' +
      '\n\n' +
      'Descubre qué inventos ya funcionan, cuáles están cerca y cuáles siguen siendo un sueño, y decide qué te gustaría tener en casa. Es una visita para familias, para quienes disfrutan una buena historia y para cualquiera que se pregunte qué viene después del mañana.',
  },
  highlights: [
    {
      en: 'Ideas from stories that are turning into real technology',
      es: 'Ideas de la ficción que se están volviendo tecnología real',
    },
    {
      en: 'Hands-on challenges that put far-out ideas to the test',
      es: 'Retos participativos que ponen a prueba ideas de otro mundo',
    },
    {
      en: 'Big questions about the future, asked in a playful way',
      es: 'Grandes preguntas sobre el futuro, planteadas de forma divertida',
    },
    {
      en: 'Stand on a starship bridge in the green-screen photo booth',
      es: 'Párate en el puente de una nave estelar, en la cabina de fotos',
    },
  ],
  duration_minutes: 75,
  ages: { en: 'All ages', es: 'Para todas las edades' },
  good_to_know: [
    {
      en: 'Please arrive 10 minutes before your entry time, with your ticket ready on your phone.',
      es: 'Llega 10 minutos antes de tu hora de entrada, con el boleto listo en tu celular.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan boleto.',
    },
    {
      en: 'The hall is air-conditioned and can feel cool. A light jacket is a good idea.',
      es: 'La sala tiene aire acondicionado y puede sentirse fresca. Conviene traer una chaqueta ligera.',
    },
    {
      en: 'The whole route is step-free. Wheelchairs and strollers are welcome, and the lockers are free.',
      es: 'Todo el recorrido es accesible, sin escalones. Las sillas de ruedas y los cochecitos de bebé son bienvenidos, y los casilleros son gratuitos.',
    },
  ],
  faq: [
    {
      q: { en: 'Do I need to book ahead?', es: '¿Necesito reservar con anticipación?' },
      a: {
        en: 'It is the best way to get the time you want. Weekends and school holidays fill up first.',
        es: 'Es la mejor manera de conseguir la hora que quieres. Los fines de semana y las vacaciones escolares se llenan primero.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reserva?' },
      a: {
        en: 'Yes. You can move it yourself up to 24 hours before your entry time. After that, ask our box office team.',
        es: 'Sí. Puedes cambiarla por tu cuenta hasta 24 horas antes de tu hora de entrada. Después, consulta con el equipo de taquilla.',
      },
    },
    {
      q: { en: 'Is it suitable for young children?', es: '¿Es adecuada para niños pequeños?' },
      a: {
        en: 'Yes. There is plenty to touch and try, and an adult can help with the reading. Children under 4 come in free.',
        es: 'Sí. Hay mucho para tocar y probar, y un adulto puede ayudar con la lectura. Los menores de 4 años entran gratis.',
      },
    },
  ],
  art: {
    hero: 'future-city.jpg',
    card: 'starship-bridge.jpg',
    tall: 'future-city.jpg',
    voucher: 'future-city.jpg',
  },
  tint: '#1e1d21',
  venue: {
    name: 'Seaward Exhibition Hall',
    city: 'Singapore',
    country: 'SG',
    address: 'Kallang, Singapore',
    timezone: 'Asia/Singapore',
    currency: 'SGD',
    locale: 'en',
    tax: { mode: 'included', rate_bps: 900, label: { en: 'GST', es: 'GST' } },
  },
  run: {
    starts_in_days: -38,
    length_days: 133,
    weekly: {
      mon: [],
      tue: [['10:00', '18:00']],
      wed: [['10:00', '18:00']],
      thu: [['10:00', '18:00']],
      fri: [['10:00', '21:00']],
      sat: [['10:00', '21:00']],
      sun: [['10:00', '18:00']],
    },
    slot_minutes: 30,
    slot_capacity: 60,
    last_entry_minutes: 60,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 59', es: 'De 13 a 59 años' },
      access: 'timed',
      price: 2800,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 1900,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 60 and over', es: 'A partir de 60 años' },
      access: 'timed',
      price: 2400,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 2300,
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
      price: 9000,
      admits: 4,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Go straight to the front of the queue at your entry time.',
        es: 'Pasa directo al frente de la fila a tu hora de entrada.',
      },
      access: 'timed',
      price: 4100,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Future city portrait', es: 'Retrato en la ciudad del futuro' },
      description: {
        en: 'One green-screen photo at our booth, on a rain-bright plaza between glowing towers. You get one print and a digital copy by email. You can choose the starship bridge instead.',
        es: 'Una foto con pantalla verde en nuestra cabina, en una plaza que brilla tras la lluvia, entre torres iluminadas. Recibes una impresión y una copia digital por correo electrónico. Si prefieres, elige el puente de la nave estelar.',
      },
      price: 1200,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Starship crew album', es: 'Álbum de la tripulación estelar' },
      description: {
        en: 'Three prints for the whole crew, in the future city, on the starship bridge or both, plus the digital copies by email.',
        es: 'Tres impresiones para toda la tripulación, en la ciudad del futuro, en el puente de la nave estelar o en ambos, y las copias digitales por correo electrónico.',
      },
      price: 2600,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'Voices of the future audio guide', es: 'Audioguía Voces del futuro' },
      description: {
        en: 'A friendly computer voice guides you through the galleries and sorts fact from fiction. It plays on your own phone, so bring headphones.',
        es: 'Una amable voz de computadora te guía por las salas y separa los hechos de la ficción. Se escucha en tu propio celular. Trae audífonos.',
      },
      price: 500,
    },
    {
      code: 'lab',
      kind: 'experience',
      name: { en: 'Robot coding lab', es: 'Laboratorio de robots' },
      description: {
        en: 'A 30-minute session with a guide. Give a small robot its instructions and steer it through a maze. No experience needed.',
        es: 'Una sesión de 30 minutos con un guía. Dale instrucciones a un robot pequeño y llévalo por un laberinto. No hace falta experiencia.',
      },
      price: 1000,
    },
  ],
  promos: [
    {
      code: 'STARSHIP15',
      label: { en: 'Starship offer', es: 'Oferta nave estelar' },
      kind: 'percent',
      value: 15,
    },
    {
      code: 'FUTURE5',
      label: { en: 'Future saver', es: 'Descuento del futuro' },
      kind: 'amount',
      value: 500,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Sort fact from fiction', es: 'Separa los hechos de la ficción' },
      description: {
        en: 'Your class tests ideas borrowed from stories and decides which are possible today, soon or never. It fits well with physics, computing and creative writing. Activity sheets for two levels are included.',
        es: 'Tu grupo pone a prueba ideas tomadas de los relatos y decide cuáles son posibles hoy, pronto o nunca. Encaja con física, computación y escritura creativa. Incluye hojas de actividades para dos niveles.',
      },
      price_per_head: 1600,
      min_size: 20,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Future crew outing', es: 'Salida de la tripulación del futuro' },
      description: {
        en: 'A shared entry time for your club, company or birthday party, with a welcome from our team before you step into tomorrow.',
        es: 'Una hora de entrada compartida para tu club, empresa o fiesta de cumpleaños, con una bienvenida de nuestro equipo antes de entrar al mañana.',
      },
      price_per_head: 2300,
      min_size: 12,
    },
  ],
  voucher: {
    title: { en: 'A ticket to tomorrow', es: 'Un boleto al mañana' },
    blurb: {
      en: 'Give someone a look at what comes next, and let them choose the day.',
      es: 'Regala un vistazo a lo que viene. Quien lo recibe elige el día.',
    },
    amounts: [3000, 5000, 8000, 10000],
  },
}

export default exhibition
