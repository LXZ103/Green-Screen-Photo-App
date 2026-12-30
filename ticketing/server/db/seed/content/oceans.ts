import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'oceans',
  name: 'Oceans: The World Beneath the Waves',
  short: 'Oceans',
  tagline: {
    en: 'Dive in, from the sunlit reef to the deep',
    es: 'Sumérgete, del arrecife soleado a las profundidades',
  },
  description: {
    en:
      'Most of our planet is covered by ocean, and much of it has never been seen. This exhibition takes you below the surface, from bright coral reefs to the cold, dark water of the deep, and introduces the animals that live along the way.' +
      '\n\n' +
      'You also see how scientists study the sea, and what they are learning about its future. Allow about an hour. Before you go, dive into the green screen and come home with a photo from the reef, sea turtle included.',
    es:
      'La mayor parte de nuestro planeta está cubierta por océano, y gran parte nunca ha sido vista. Esta exposición te lleva bajo la superficie, de los arrecifes de coral llenos de luz al agua fría y oscura de las profundidades, y te presenta a los animales que viven allí.' +
      '\n\n' +
      'También ves cómo estudian el mar los científicos y qué están aprendiendo sobre su futuro. Reserva cerca de una hora. Antes de irte, sumérgete en la pantalla verde y vuelve a casa con una foto desde el arrecife, con tortuga marina incluida.',
  },
  highlights: [
    {
      en: 'Travel from a sunlit coral reef down to the deep sea',
      es: 'Viaja de un arrecife de coral soleado al fondo del mar',
    },
    {
      en: 'Meet the animals that live at every depth',
      es: 'Conoce a los animales que viven en cada profundidad',
    },
    {
      en: 'See how scientists explore the ocean from a research ship',
      es: 'Mira cómo los científicos exploran el océano desde un barco',
    },
    {
      en: 'Swim with a sea turtle at the green-screen photo booth',
      es: 'Nada con una tortuga marina en la cabina de fotos',
    },
  ],
  duration_minutes: 60,
  ages: { en: 'All ages', es: 'Para todas las edades' },
  good_to_know: [
    {
      en: 'With a timed ticket, arrive 10 minutes early. With a day ticket, come when you like on the day you chose.',
      es: 'Con entrada con hora, llega 10 minutos antes. Con entrada de día, ven cuando quieras el día que elegiste.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan entrada.',
    },
    {
      en: 'Prams and wheelchairs are welcome. The whole route is step-free.',
      es: 'Los cochecitos de bebé y las sillas de ruedas son bienvenidos. Todo el recorrido es accesible, sin escalones.',
    },
    {
      en: 'Photos are welcome, without flash. Please bring small bags only.',
      es: 'Puedes tomar fotos, sin flash. Por favor, trae solo bolsos pequeños.',
    },
  ],
  faq: [
    {
      q: { en: 'What is the day ticket?', es: '¿Qué es la entrada de día?' },
      a: {
        en: 'It has no entry time. Choose your day and come in whenever you like, until last entry. It costs a little more than a timed ticket.',
        es: 'No tiene hora de entrada. Elige tu día y entra cuando quieras, hasta el último acceso. Cuesta un poco más que una entrada con hora.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reserva?' },
      a: {
        en: 'Yes. You can move it yourself up to 24 hours before your visit. After that, ask at the box office.',
        es: 'Sí. Puedes cambiarla tú mismo hasta 24 horas antes de tu visita. Después, pregunta en la taquilla.',
      },
    },
    {
      q: { en: 'Is it suitable for young children?', es: '¿Es apta para niños pequeños?' },
      a: {
        en: 'Yes. There is plenty to look at for every age, and prams are welcome all the way through.',
        es: 'Sí. Hay mucho que ver para todas las edades, y los cochecitos de bebé son bienvenidos en todo el recorrido.',
      },
    },
  ],
  art: {
    hero: 'coral-reef.jpg',
    card: 'research-vessel.jpg',
    tall: 'coral-reef.jpg',
    voucher: 'antarctic-ice.jpg',
  },
  tint: '#1b292d',
  venue: {
    name: 'Southerly Pavilion',
    city: 'Sydney',
    region: 'New South Wales',
    country: 'AU',
    address: 'Pyrmont, Sydney',
    timezone: 'Australia/Sydney',
    currency: 'AUD',
    locale: 'en',
    tax: { mode: 'included', rate_bps: 1000, label: { en: 'GST', es: 'GST' } },
  },
  run: {
    starts_in_days: 9,
    length_days: 170,
    weekly: {
      mon: [['10:00', '17:00']],
      tue: [['10:00', '17:00']],
      wed: [['10:00', '17:00']],
      thu: [['10:00', '17:00']],
      fri: [['10:00', '20:00']],
      sat: [['10:00', '20:00']],
      sun: [['10:00', '17:00']],
    },
    slot_minutes: 30,
    slot_capacity: 70,
    last_entry_minutes: 60,
    day_capacity: 200,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'timed',
      price: 3400,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 2200,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 2900,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 2800,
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
      price: 10900,
      admits: 4,
    },
    {
      code: 'day',
      name: { en: 'Day ticket', es: 'Entrada de día' },
      description: {
        en: 'Walk in at any time on the day you choose',
        es: 'Entra a cualquier hora del día que elijas',
      },
      access: 'day',
      price: 4900,
      admits: 1,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Come at any time on the day you choose and go straight to the front of the queue.',
        es: 'Ven a cualquier hora del día que elijas y pasa directo al frente de la fila.',
      },
      access: 'day',
      price: 6600,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Coral reef portrait', es: 'Retrato en el arrecife de coral' },
      description: {
        en: 'One green-screen photo at our booth. You get one print and a digital copy by email. Choose the coral reef or any other backdrop.',
        es: 'Una foto con pantalla verde en nuestra cabina. Recibes una impresión y una copia digital por correo electrónico. Elige el arrecife de coral o cualquier otro fondo.',
      },
      price: 1500,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Deep blue photo set', es: 'Set de fotos Azul profundo' },
      description: {
        en: 'Three prints on the backdrops you like best, from the research vessel to the Antarctic sea ice, plus the digital copies by email.',
        es: 'Tres impresiones con los fondos que más te gusten, del buque de investigación al hielo marino antártico, y las copias digitales por correo electrónico.',
      },
      price: 3500,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'Sounds of the sea audio guide', es: 'Audioguía Sonidos del mar' },
      description: {
        en: 'Whale song, crackling reefs and the story of each part of the ocean, on your own phone. Bring headphones.',
        es: 'Cantos de ballena, arrecifes que crujen y la historia de cada parte del océano, en tu propio teléfono. Trae audífonos.',
      },
      price: 700,
    },
  ],
  promos: [
    {
      code: 'CORALREEF15',
      label: { en: 'Coral reef offer', es: 'Oferta arrecife de coral' },
      kind: 'percent',
      value: 15,
    },
    {
      code: 'SEATURTLE5',
      label: { en: 'Sea turtle saver', es: 'Descuento tortuga marina' },
      kind: 'amount',
      value: 500,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Chart the ocean, layer by layer', es: 'Traza el océano, capa por capa' },
      description: {
        en: 'Students follow the ocean from the surface to the sea floor and record light, temperature and life at each layer. It supports science, geography and sustainability.',
        es: 'Los estudiantes siguen el océano de la superficie al fondo marino y registran la luz, la temperatura y la vida de cada capa. Apoya ciencias, geografía y sostenibilidad.',
      },
      price_per_head: 1400,
      min_size: 20,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Ocean explorers outing', es: 'Salida de exploradores del océano' },
      description: {
        en: 'A shared entry time for swim clubs, workplaces and birthday parties, with a welcome from our team at the door.',
        es: 'Una hora de entrada compartida para clubes de natación, empresas y fiestas de cumpleaños, con una bienvenida de nuestro equipo en la puerta.',
      },
      price_per_head: 2800,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A dive into the deep blue', es: 'Una inmersión en el azul profundo' },
    blurb: {
      en: 'Give a day under the waves. They choose the date; the reef is waiting.',
      es: 'Regala un día bajo las olas. Quien lo recibe elige la fecha; el arrecife espera.',
    },
    amounts: [5000, 7500, 10000, 15000],
  },
}

export default exhibition
