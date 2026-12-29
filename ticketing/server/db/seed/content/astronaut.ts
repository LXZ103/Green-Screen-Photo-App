import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'astronaut',
  name: 'Astronaut',
  short: 'Astronaut',
  tagline: {
    en: 'Find out what it takes to leave the planet',
    es: 'Descubre lo que hace falta para dejar el planeta',
  },
  description: {
    en:
      'Space looks calm from the ground. Getting there is hard work. Astronaut follows the journey from the first day of training to daily life in orbit, and asks the question every visitor wants answered: could you do it yourself?' +
      '\n\n' +
      'Along the way you learn how crews prepare for launch, how they eat, sleep and stay well far from home, and how much teamwork a single mission takes. It is a visit for curious children, and for adults who never stopped looking up.',
    es:
      'Desde la Tierra, el espacio parece tranquilo. Llegar hasta allá cuesta mucho trabajo. Astronaut recorre el camino completo, desde el primer día de entrenamiento hasta la vida diaria en órbita, y plantea la pregunta que todos nos hacemos: ¿podrías lograrlo tú?' +
      '\n\n' +
      'En el recorrido aprendes cómo se prepara una tripulación para el despegue, cómo se come, se duerme y se cuida la salud lejos de casa, y cuánto trabajo en equipo exige una sola misión. Es una visita para niños curiosos y para adultos que nunca dejaron de mirar al cielo.',
  },
  highlights: [
    {
      en: 'See how a crew trains for launch and for life in orbit',
      es: 'Mira cómo se entrena una tripulación para vivir en órbita',
    },
    {
      en: 'Find out how astronauts eat, sleep and keep fit in space',
      es: 'Descubre cómo se come, se duerme y se hace ejercicio allá arriba',
    },
    {
      en: 'Test the focus and teamwork a mission asks for',
      es: 'Pon a prueba la concentración y el trabajo en equipo de una misión',
    },
    {
      en: 'Pose on the moon in the green-screen photo booth',
      es: 'Posa en la Luna en la cabina de fotos con pantalla verde',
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
      en: 'Large bags and suitcases cannot come inside. Coin lockers are next to the entrance.',
      es: 'No se permite entrar con bolsos grandes ni maletas. Hay casilleros que funcionan con monedas junto a la entrada.',
    },
    {
      en: 'The whole route is step-free. Wheelchairs and strollers are welcome.',
      es: 'Todo el recorrido es accesible, sin escalones. Las sillas de ruedas y los cochecitos de bebé son bienvenidos.',
    },
  ],
  faq: [
    {
      q: { en: 'How long does a visit take?', es: '¿Cuánto dura la visita?' },
      a: {
        en: 'Most guests spend about an hour and a quarter. Once you are inside, you can stay until closing.',
        es: 'La mayoría de los visitantes se queda cerca de una hora y cuarto. Una vez adentro, puedes quedarte hasta el cierre.',
      },
    },
    {
      q: { en: 'Can I change my date or time?', es: '¿Puedo cambiar la fecha o la hora?' },
      a: {
        en: 'Yes. You can move your booking yourself up to 24 hours before your entry time. After that, ask our box office team.',
        es: 'Sí. Puedes cambiar tu reserva por tu cuenta hasta 24 horas antes de tu hora de entrada. Después, consulta con el equipo de taquilla.',
      },
    },
    {
      q: { en: 'How does the photo package work?', es: '¿Cómo funciona el paquete de fotos?' },
      a: {
        en: 'Add it to your order, then show your ticket at the photo booth. Your print is made on the spot and the digital copy goes to your email.',
        es: 'Agrégalo a tu compra y muestra tu boleto en la cabina de fotos. Tu foto se imprime en el momento y la copia digital llega a tu correo electrónico.',
      },
    },
  ],
  art: {
    hero: 'launch-pad.jpg',
    card: 'space-station.jpg',
    tall: 'launch-pad.jpg',
    voucher: 'on-the-moon.jpg',
  },
  tint: '#1e1f24',
  venue: {
    name: 'Baywind Exhibition Hall',
    city: 'Tokyo',
    country: 'JP',
    address: 'Ariake, Tokyo',
    timezone: 'Asia/Tokyo',
    currency: 'JPY',
    locale: 'en',
    tax: { mode: 'included', rate_bps: 1000, label: { en: 'consumption tax', es: 'impuesto al consumo' } },
  },
  run: {
    starts_in_days: -32,
    length_days: 154,
    weekly: {
      mon: [],
      tue: [['10:00', '18:00']],
      wed: [['10:00', '18:00']],
      thu: [['10:00', '18:00']],
      fri: [['10:00', '20:00']],
      sat: [['10:00', '20:00']],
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
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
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
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 2500,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 2400,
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
        en: 'Go straight to the front of the line at your entry time.',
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
      name: { en: 'On the moon portrait', es: 'Retrato en la Luna' },
      description: {
        en: 'One green-screen photo at our booth, on the lunar surface with the Earth in the sky behind you. You get one print and a digital copy by email. You can choose the launch pad or the space station instead.',
        es: 'Una foto con pantalla verde en nuestra cabina, en la superficie lunar y con la Tierra en el cielo. Recibes una impresión y una copia digital por correo electrónico. Si prefieres, elige la plataforma de lanzamiento o la estación espacial.',
      },
      price: 1200,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Mission album', es: 'Álbum de la misión' },
      description: {
        en: 'Three prints for the whole crew, on the launch pad, the space station, the moon or one of each, plus the digital copies by email.',
        es: 'Tres impresiones para toda la tripulación, en la plataforma de lanzamiento, la estación espacial, la Luna o una en cada lugar, y las copias digitales por correo electrónico.',
      },
      price: 2600,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'Mission control audio guide', es: 'Audioguía Control de misión' },
      description: {
        en: 'A calm voice in your ear, like a flight controller, takes you through each stage of the journey. It plays on your own phone, so bring headphones.',
        es: 'Una voz tranquila, como la de un controlador de vuelo, te acompaña en cada etapa del viaje. Se escucha en tu propio celular. Trae audífonos.',
      },
      price: 600,
    },
    {
      code: 'keepsake',
      kind: 'souvenir',
      name: { en: 'Mission logbook', es: 'Bitácora de misión' },
      description: {
        en: 'A pocket logbook for recording your own missions, with star charts inside the cover. Pick it up at the shop on your way out.',
        es: 'Una bitácora de bolsillo para anotar tus propias misiones, con mapas de estrellas en el interior de la tapa. Recógela en la tienda a la salida.',
      },
      price: 900,
    },
  ],
  promos: [
    {
      code: 'LIFTOFF10',
      label: { en: 'Liftoff offer', es: 'Oferta de despegue' },
      kind: 'percent',
      value: 10,
    },
    {
      code: 'ORBIT500',
      label: { en: 'Orbit saver', es: 'Descuento en órbita' },
      kind: 'amount',
      value: 500,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Train as a crew', es: 'Entrena como una tripulación' },
      description: {
        en: 'Your class works through the exhibition as one crew, sharing tasks and solving problems together. The visit fits well with physics, biology and physical education, and comes with an activity sheet for the classroom.',
        es: 'Tu grupo recorre la exposición como una sola tripulación, repartiendo tareas y resolviendo problemas en equipo. La visita encaja con física, biología y educación física, e incluye una hoja de actividades para el aula.',
      },
      price_per_head: 1500,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Crew outing', es: 'Salida de tripulación' },
      description: {
        en: 'A shared entry time for your club, company or birthday party, with a welcome from our team before the countdown starts.',
        es: 'Una hora de entrada compartida para tu club, empresa o fiesta de cumpleaños, con una bienvenida de nuestro equipo antes de la cuenta regresiva.',
      },
      price_per_head: 2400,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A seat on the next launch', es: 'Un asiento en el próximo lanzamiento' },
    blurb: {
      en: 'Give someone a trip to space, and let them pick the day.',
      es: 'Regala un viaje al espacio. Quien lo recibe elige el día.',
    },
    amounts: [3000, 5000, 8000, 10000],
  },
}

export default exhibition
