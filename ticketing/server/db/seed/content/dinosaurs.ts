import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'dinosaurs',
  name: 'Dinosaurs Around the World',
  short: 'Dinosaurs',
  tagline: {
    en: 'A trip around the world, back when dinosaurs ruled it',
    es: 'La vuelta al mundo en la era de los dinosaurios',
  },
  description: {
    en:
      'Long before there were maps, dinosaurs roamed every corner of the planet. This exhibition takes your family on a trip around their world, from steamy forests to wide river valleys, and shows how different lands shaped very different animals. Big ones, small ones, and some with far too many teeth.' +
      '\n\n' +
      'Allow about an hour, and longer if you have a young dinosaur expert with you. Look up at the giants, find your favourite, and finish at the green screen, where a T. rex is waiting to join your family photo.',
    es:
      'Mucho antes de que existieran los mapas, los dinosaurios recorrían todos los rincones del planeta. Esta exposición lleva a tu familia a dar la vuelta a su mundo, de selvas húmedas a anchos valles fluviales, y muestra cómo tierras distintas dieron animales muy distintos. Grandes, pequeños y algunos con demasiados dientes.' +
      '\n\n' +
      'Reserva cerca de una hora, y un poco más si vienes con un pequeño experto en dinosaurios. Mira hacia arriba a los gigantes, elige tu favorito y termina en la pantalla verde, donde un T. rex espera para salir en la foto familiar.',
  },
  highlights: [
    {
      en: 'Meet dinosaurs from all around the ancient world',
      es: 'Conoce dinosaurios de todos los rincones del mundo antiguo',
    },
    {
      en: 'See how drifting continents shaped very different animals',
      es: 'Descubre cómo la deriva continental creó animales distintos',
    },
    {
      en: 'Find out how fossils are dug up and pieced together',
      es: 'Aprende cómo se excavan y se arman los fósiles',
    },
    {
      en: 'Take a family photo with a T. rex at the green screen',
      es: 'Tómate una foto familiar con un T. rex en la pantalla verde',
    },
  ],
  duration_minutes: 60,
  ages: { en: 'All ages', es: 'Para todas las edades' },
  good_to_know: [
    {
      en: 'Please arrive 10 minutes before your entry time.',
      es: 'Llega 10 minutos antes de tu hora de entrada.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan entrada.',
    },
    {
      en: 'Strollers are welcome. Please leave large bags at home.',
      es: 'Los cochecitos de bebé son bienvenidos. Por favor, deja los bolsos grandes en casa.',
    },
    {
      en: 'The route is step-free. Photos and videos are welcome.',
      es: 'El recorrido es accesible, sin escalones. Puedes tomar fotos y videos.',
    },
  ],
  faq: [
    {
      q: { en: 'Is it too scary for small children?', es: '¿Asusta a los niños pequeños?' },
      a: {
        en: 'Most children love it. The dinosaurs are big, so stay close to little ones at first and let them set the pace.',
        es: 'A la mayoría le encanta. Los dinosaurios son grandes, así que quédate cerca de los más pequeños al principio y deja que ellos marquen el ritmo.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reserva?' },
      a: {
        en: 'Yes. You can move it yourself up to 2 hours before your entry time. After that, ask our team at the box office.',
        es: 'Sí. Puedes cambiarla tú mismo hasta 2 horas antes de tu hora de entrada. Después, consulta con nuestro equipo en la taquilla.',
      },
    },
    {
      q: { en: 'Can we buy tickets at the door?', es: '¿Podemos comprar entradas en la puerta?' },
      a: {
        en: 'Yes, at the box office, if there is still room for that entry time. Booking online is the surest way to get the time you want.',
        es: 'Sí, en la taquilla, si todavía hay lugar para esa hora de entrada. Comprar en línea es la forma más segura de conseguir la hora que quieres.',
      },
    },
  ],
  art: {
    hero: 't-rex-clearing.jpg',
    card: 'sauropod-valley.jpg',
    tall: 't-rex-tall.jpg',
    voucher: 'triceratops-family.jpg',
  },
  tint: '#1c1a12',
  venue: {
    name: 'Cedar Wharf Pavilion',
    city: 'Toronto',
    region: 'Ontario',
    country: 'CA',
    address: 'Port Lands, Toronto',
    timezone: 'America/Toronto',
    currency: 'CAD',
    locale: 'en',
    tax: { mode: 'added', rate_bps: 1300, label: { en: 'HST', es: 'HST' } },
  },
  run: {
    starts_in_days: -23,
    length_days: 140,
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
    slot_capacity: 80,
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
      price: 2700,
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
      price: 8600,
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
      price: 4200,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'T. rex clearing portrait', es: 'Retrato en el claro del T. rex' },
      description: {
        en: 'One green-screen photo at our booth. You get one print and a digital copy by email. Choose the T. rex clearing or any other backdrop.',
        es: 'Una foto con pantalla verde en nuestra cabina. Recibes una impresión y una copia digital por correo electrónico. Elige el claro del T. rex o cualquier otro fondo.',
      },
      price: 1400,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Around the world photo set', es: 'Set de fotos La vuelta al mundo' },
      description: {
        en: 'Three prints on the backdrops you like best, from the sauropod valley to the fossil dig, plus the digital copies by email.',
        es: 'Tres impresiones con los fondos que más te gusten, del valle de los saurópodos a la excavación de fósiles, y las copias digitales por correo electrónico.',
      },
      price: 3200,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'keepsake',
      kind: 'souvenir',
      name: { en: 'Dinosaur tooth cast', es: 'Réplica de un diente de dinosaurio' },
      description: {
        en: 'A cast of a dinosaur tooth in a small box, with a card that tells its story. Pick it up at the shop.',
        es: 'Una réplica de un diente de dinosaurio en una cajita, con una tarjeta que cuenta su historia. Recógela en la tienda.',
      },
      price: 900,
    },
    {
      code: 'dig',
      kind: 'experience',
      name: { en: 'Fossil dig session', es: 'Sesión de excavación de fósiles' },
      description: {
        en: 'Twenty minutes at the dig pit with a brush and a trowel. Uncover a buried skeleton, bone by bone.',
        es: 'Veinte minutos en el foso de excavación con brocha y palita. Descubre un esqueleto enterrado, hueso por hueso.',
      },
      price: 800,
    },
  ],
  promos: [
    {
      code: 'TREX10',
      label: { en: 'T. rex offer', es: 'Oferta T. rex' },
      kind: 'percent',
      value: 10,
    },
    {
      code: 'SAUROPOD5',
      label: { en: 'Sauropod saver', es: 'Descuento saurópodo' },
      kind: 'amount',
      value: 500,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Measure, map and dig', es: 'Medir, mapear y excavar' },
      description: {
        en: 'Your class works like a field team. Students measure footprints, map where each dinosaur lived and read the clues in fossils. It fits well with science and geography.',
        es: 'Tu grupo trabaja como un equipo de campo. Los estudiantes miden huellas, ubican en el mapa dónde vivió cada dinosaurio y leen las pistas de los fósiles. Encaja con ciencias y geografía.',
      },
      price_per_head: 1200,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Dinosaur birthday expedition', es: 'Expedición de cumpleaños con dinosaurios' },
      description: {
        en: 'A shared entry time for your birthday party, club or team, with an explorer from our team to welcome you at the door.',
        es: 'Una hora de entrada compartida para tu fiesta de cumpleaños, club o equipo, con un explorador de nuestro equipo que les da la bienvenida en la puerta.',
      },
      price_per_head: 2200,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A ticket to the age of dinosaurs', es: 'Una entrada a la era de los dinosaurios' },
    blurb: {
      en: 'For the dinosaur fan in your life. They choose the day and bring the family.',
      es: 'Para ese fan de los dinosaurios que conoces. Quien lo recibe elige el día y viene con la familia.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
