import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'super-human',
  name: 'Super Human: Power of Technology',
  short: 'Super Human',
  tagline: {
    en: 'See how technology stretches what a body can do',
    es: 'La tecnología que amplía lo que un cuerpo puede hacer',
  },
  description: {
    en:
      'Glasses, running shoes, the phone in your pocket. People have always used tools to do more than the body can manage alone. Super Human: Power of Technology looks at how far that idea has come, and where it is heading.' +
      '\n\n' +
      'See how engineers learn from the body to design aids that restore movement, sharpen the senses and extend our reach. The visit invites you to think about your own strength, speed and senses, and about which powers you would choose.',
    es:
      'Unos lentes, unos zapatos para correr, el teléfono en el bolsillo. Las personas siempre hemos usado herramientas para hacer más de lo que el cuerpo logra por sí solo. Super Human: Power of Technology muestra hasta dónde ha llegado esa idea y hacia dónde va.' +
      '\n\n' +
      'Mira cómo la ingeniería aprende del cuerpo para diseñar dispositivos que devuelven el movimiento, afinan los sentidos y amplían nuestro alcance. La visita te invita a pensar en tu propia fuerza, tu velocidad y tus sentidos, y en qué poderes elegirías.',
  },
  highlights: [
    {
      en: 'Technology that helps people move, see, hear and heal',
      es: 'Tecnología que ayuda a moverse, ver, oír y sanar',
    },
    {
      en: 'How engineers borrow ideas from the human body',
      es: 'Cómo la ingeniería toma ideas del cuerpo humano',
    },
    {
      en: 'Questions about where human and machine meet',
      es: 'Preguntas sobre dónde se encuentran la persona y la máquina',
    },
    {
      en: 'A portrait in the bionics lab in the green-screen photo booth',
      es: 'Un retrato en el laboratorio de biónica, en la cabina de fotos',
    },
  ],
  duration_minutes: 60,
  ages: { en: 'Best for ages 8 and up', es: 'Ideal a partir de los 8 años' },
  good_to_know: [
    {
      en: 'Please arrive 10 minutes before your entry time. Entry is every half hour.',
      es: 'Llega 10 minutos antes de tu hora de entrada. Se entra cada media hora.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan entrada.',
    },
    {
      en: 'Parking at the venue is free, and taxis can drop guests at the main door.',
      es: 'El estacionamiento del recinto es gratuito, y los taxis pueden dejar a los visitantes en la puerta principal.',
    },
    {
      en: 'The galleries are step-free. Wheelchairs can be borrowed at the entrance at no charge.',
      es: 'Las salas son accesibles, sin escalones. En la entrada se prestan sillas de ruedas sin costo.',
    },
  ],
  faq: [
    {
      q: { en: 'How long does a visit take?', es: '¿Cuánto dura la visita?' },
      a: {
        en: 'About an hour. You are welcome to stay longer.',
        es: 'Cerca de una hora. Puedes quedarte más tiempo si quieres.',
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
      q: { en: 'Do prices include tax and fees?', es: '¿Los precios incluyen impuestos y gastos de gestión?' },
      a: {
        en: 'Yes. The price you see is the price you pay. Tax is included and there is no booking fee.',
        es: 'Sí. El precio que ves es el que pagas. Los impuestos están incluidos y no hay gastos de gestión.',
      },
    },
  ],
  art: {
    hero: 'bionics-lab.jpg',
    card: 'bionics-lab.jpg',
    tall: 'bionics-lab.jpg',
    voucher: 'bionics-lab.jpg',
  },
  tint: '#323332',
  venue: {
    name: 'Sandglass Exhibition Pavilion',
    city: 'Dubai',
    country: 'AE',
    address: 'Al Quoz, Dubai',
    timezone: 'Asia/Dubai',
    currency: 'AED',
    locale: 'en',
    tax: { mode: 'included', rate_bps: 500, label: { en: 'VAT', es: 'IVA' } },
  },
  run: {
    starts_in_days: 9,
    length_days: 147,
    weekly: {
      mon: [['10:00', '20:00']],
      tue: [['10:00', '20:00']],
      wed: [['10:00', '20:00']],
      thu: [['10:00', '20:00']],
      fri: [['10:00', '22:00']],
      sat: [['10:00', '22:00']],
      sun: [['10:00', '20:00']],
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
      price: 9500,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 6500,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 60 and over', es: 'A partir de 60 años' },
      access: 'timed',
      price: 8000,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 7500,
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
      price: 30500,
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
      price: 13800,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Bionics lab portrait', es: 'Retrato en el laboratorio de biónica' },
      description: {
        en: 'One green-screen photo at our booth, in a bright lab between powered suits and robot arms. You get one print and a digital copy by email.',
        es: 'Una foto con pantalla verde en nuestra cabina, en un laboratorio luminoso, entre trajes motorizados y brazos robóticos. Recibes una impresión y una copia digital por correo electrónico.',
      },
      price: 4000,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Power pose photo set', es: 'Set de fotos Pose de poder' },
      description: {
        en: 'Three prints in the bionics lab, with a different pose on each, for you or for the whole family, plus the digital copies by email.',
        es: 'Tres impresiones en el laboratorio de biónica, con una pose distinta en cada una, para ti o para toda la familia, y las copias digitales por correo electrónico.',
      },
      price: 8500,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'Body and machine audio guide', es: 'Audioguía Cuerpo y máquina' },
      description: {
        en: 'Short, clear commentary at each stop on how the technology works and who it helps. It plays on your own phone, so bring headphones.',
        es: 'Comentarios breves y claros en cada parada sobre cómo funciona la tecnología y a quién ayuda. Se escucha en tu propio teléfono. Trae audífonos.',
      },
      price: 2000,
    },
  ],
  promos: [
    {
      code: 'BIONIC15',
      label: { en: 'Bionic offer', es: 'Oferta biónica' },
      kind: 'percent',
      value: 15,
    },
    {
      code: 'POWERUP20',
      label: { en: 'Power up saver', es: 'Descuento superpoder' },
      kind: 'amount',
      value: 2000,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Measure your own powers', es: 'Mide tus propios poderes' },
      description: {
        en: 'Students record their reach, grip and reaction time, then compare the numbers with what technology can add. It fits well with biology, physics, and design and technology. A results sheet goes back to class.',
        es: 'Cada estudiante registra su alcance, su fuerza de agarre y su tiempo de reacción, y compara los datos con lo que puede sumar la tecnología. Encaja con biología, física, y diseño y tecnología. La hoja de resultados vuelve al aula.',
      },
      price_per_head: 5500,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Team power challenge', es: 'Reto de poder en equipo' },
      description: {
        en: 'A shared entry time for your club, company or birthday party. Split into teams and see who scores highest, with a host from our team to keep the tally.',
        es: 'Una hora de entrada compartida para tu club, empresa o fiesta de cumpleaños. Divídanse en equipos y vean quién suma más puntos, con alguien de nuestro equipo para llevar la cuenta.',
      },
      price_per_head: 8000,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'The gift of extra powers', es: 'El regalo de los superpoderes' },
    blurb: {
      en: 'Give someone an hour of big ideas about the body and its tools. They choose the day.',
      es: 'Regala una hora de grandes ideas sobre el cuerpo y sus herramientas. Quien lo recibe elige el día.',
    },
    amounts: [10000, 20000, 30000, 50000],
  },
}

export default exhibition
