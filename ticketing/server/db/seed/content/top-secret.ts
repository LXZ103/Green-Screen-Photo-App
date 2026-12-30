import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'top-secret',
  name: 'Top Secret: License to Spy',
  short: 'Top Secret',
  tagline: {
    en: 'Your mission: think like a spy',
    es: 'Tu misión: pensar como un espía',
  },
  description: {
    en:
      'Every good spy starts with sharp eyes and a cool head. Top Secret: License to Spy hands you a mission and lets you work through it the way an agent would, by watching closely, listening carefully and thinking twice.' +
      '\n\n' +
      'Along the way you meet the science behind the stories, from secret codes to hidden signals. It is playful, hands-on and best with a partner. Bring someone you trust. In this line of work, that matters. Entry is in small groups, so every agent gets a turn.',
    es:
      'Todo buen espía empieza con ojos atentos y cabeza fría. Top Secret: License to Spy te entrega una misión y te deja resolverla como lo haría un agente: observando con cuidado, escuchando con atención y pensando dos veces.' +
      '\n\n' +
      'En el camino conoces la ciencia que hay detrás de las historias, desde los códigos secretos hasta las señales ocultas. Es una visita divertida y participativa, y se disfruta más en pareja. Trae a alguien de confianza: en este oficio, eso importa. Se entra en grupos pequeños, para que cada agente tenga su turno.',
  },
  highlights: [
    {
      en: 'Take on a mission and follow the clues to the end',
      es: 'Acepta una misión y sigue las pistas hasta el final',
    },
    {
      en: 'Crack codes and spot what others miss',
      es: 'Descifra códigos y detecta lo que otros no ven',
    },
    {
      en: 'Learn the science behind the tools of the trade',
      es: 'Aprende la ciencia detrás de las herramientas del oficio',
    },
    {
      en: 'Report for duty in the operations room at the photo booth',
      es: 'Preséntate en la sala de operaciones, en la cabina de fotos',
    },
  ],
  duration_minutes: 60,
  ages: { en: 'Best for ages 7 and up', es: 'Ideal a partir de los 7 años' },
  good_to_know: [
    {
      en: 'Entry is every 15 minutes, in small groups. Please arrive 10 minutes before your time.',
      es: 'Se entra cada 15 minutos, en grupos pequeños. Llega 10 minutos antes de tu hora.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan entrada.',
    },
    {
      en: 'All bags pass a quick check at the door. Large bags and luggage cannot come inside.',
      es: 'Todos los bolsos pasan por una revisión rápida en la puerta. No se permite entrar con bolsos grandes ni equipaje.',
    },
    {
      en: 'Some rooms are dimly lit. The route is step-free, and staff can turn the lights up on request.',
      es: 'Algunas salas tienen poca luz. El recorrido es accesible, sin escalones, y el personal puede subir la iluminación si lo pides.',
    },
  ],
  faq: [
    {
      q: { en: 'Can I change my entry time?', es: '¿Puedo cambiar mi hora de entrada?' },
      a: {
        en: 'Yes. You can move your booking yourself up to 2 hours before your entry time. After that, ask our box office team.',
        es: 'Sí. Puedes cambiar tu reserva por tu cuenta hasta 2 horas antes de tu hora de entrada. Después, consulta con el equipo de taquilla.',
      },
    },
    {
      q: { en: 'Is tax included in the price?', es: '¿El precio incluye impuestos?' },
      a: {
        en: 'No. Sales tax is added at checkout, and you always see the full total before you pay. There is no booking fee.',
        es: 'No. El impuesto sobre las ventas se suma al pagar, y siempre ves el total completo antes de confirmar. No hay gastos de gestión.',
      },
    },
    {
      q: { en: 'Can younger children take part?', es: '¿Pueden participar los niños más pequeños?' },
      a: {
        en: 'Yes, with an adult to help read the clues. The mission works best from about age 7.',
        es: 'Sí, con un adulto que los ayude a leer las pistas. La misión se disfruta más a partir de los 7 años.',
      },
    },
  ],
  art: {
    hero: 'operations-room.jpg',
    card: 'rooftop-helipad.jpg',
    tall: 'operations-room.jpg',
    voucher: 'operations-room.jpg',
  },
  tint: '#0c1114',
  venue: {
    name: 'Slipway Exhibition Hall',
    city: 'Washington',
    region: 'DC',
    country: 'US',
    address: 'Navy Yard, Washington',
    timezone: 'America/New_York',
    currency: 'USD',
    locale: 'en',
    tax: { mode: 'added', rate_bps: 600, label: { en: 'sales tax', es: 'impuesto sobre las ventas' } },
  },
  run: {
    starts_in_days: -8,
    length_days: 168,
    weekly: {
      mon: [],
      tue: [['10:00', '18:00']],
      wed: [['10:00', '18:00']],
      thu: [['10:00', '18:00']],
      fri: [['10:00', '20:00']],
      sat: [['10:00', '20:00']],
      sun: [['10:00', '18:00']],
    },
    slot_minutes: 15,
    slot_capacity: 30,
    last_entry_minutes: 60,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 2,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'timed',
      price: 2600,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 1800,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 2300,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 2200,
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
      price: 8300,
      admits: 4,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Go straight to the front of the line at your entry time.',
        es: 'Pasa directo al frente de la fila a tu hora de entrada.',
      },
      access: 'timed',
      price: 3900,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Operations room portrait', es: 'Retrato en la sala de operaciones' },
      description: {
        en: 'One green-screen photo at our booth, in front of a wall-sized world map, like an agent reporting for duty. You get one print and a digital copy by email. You can choose the rooftop helipad instead.',
        es: 'Una foto con pantalla verde en nuestra cabina, frente a un mapa del mundo que cubre toda la pared, como un agente que se presenta para su misión. Recibes una impresión y una copia digital por correo electrónico. Si prefieres, elige el helipuerto de la azotea.',
      },
      price: 1200,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Agent dossier photo set', es: 'Set de fotos Expediente de agente' },
      description: {
        en: 'Three prints for you and your team, in the operations room, on the rooftop helipad or both, plus the digital copies by email.',
        es: 'Tres impresiones para ti y tu equipo, en la sala de operaciones, en el helipuerto de la azotea o en ambos, y las copias digitales por correo electrónico.',
      },
      price: 2800,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'Mission briefing audio guide', es: 'Audioguía Informe de misión' },
      description: {
        en: 'A voice in your ear gives you hints and background at each stage of the mission. It plays on your own phone, so bring headphones.',
        es: 'Una voz al oído te da pistas y contexto en cada etapa de la misión. Se escucha en tu propio teléfono. Trae audífonos.',
      },
      price: 500,
    },
    {
      code: 'keepsake',
      kind: 'souvenir',
      name: { en: 'Junior agent field kit', es: 'Kit del agente principiante' },
      description: {
        en: 'A notebook, an invisible-ink pen and a code wheel in a small pouch. Pick it up at the shop on your way out.',
        es: 'Una libreta, un bolígrafo de tinta invisible y una rueda de claves en un estuche pequeño. Recógelo en la tienda a la salida.',
      },
      price: 1400,
    },
  ],
  promos: [
    {
      code: 'AGENT10',
      label: { en: 'New agent offer', es: 'Oferta para nuevos agentes' },
      kind: 'percent',
      value: 10,
    },
    {
      code: 'CIPHER5',
      label: { en: 'Cipher saver', es: 'Descuento en clave' },
      kind: 'amount',
      value: 500,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Crack the case', es: 'Resuelve el caso' },
      description: {
        en: 'Your class splits into teams, gathers evidence and decodes messages to solve one shared case. It fits well with math, science and language arts, and comes with a debrief sheet for the classroom.',
        es: 'Tu grupo se divide en equipos, reúne pruebas y descifra mensajes para resolver un mismo caso. Encaja con matemáticas, ciencias y lenguaje, e incluye una hoja de conclusiones para el aula.',
      },
      price_per_head: 1500,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Team mission', es: 'Misión en equipo' },
      description: {
        en: 'A shared entry time for your club, company or birthday party, with a mission briefing from our team at the door.',
        es: 'Una hora de entrada compartida para tu club, empresa o fiesta de cumpleaños, con las instrucciones de la misión a cargo de nuestro equipo en la puerta.',
      },
      price_per_head: 2200,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A mission for someone you trust', es: 'Una misión para alguien de confianza' },
    blurb: {
      en: 'Hand over the assignment and let them choose the day. Discretion advised.',
      es: 'Entrega el encargo. Quien lo recibe elige el día. Se recomienda discreción.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
