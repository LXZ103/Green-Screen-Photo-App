import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
// The texts describe street art in general terms: no real artworks, and nothing that suggests the artist takes part.
const exhibition: SeedExhibition = {
  slug: 'banksy',
  name: 'The Banksy Exhibition',
  short: 'Banksy',
  tagline: {
    en: 'Street art with something to say',
    es: 'Arte urbano con mucho que decir',
  },
  description: {
    en:
      'Street art was never meant for quiet rooms. This exhibition brings its spirit indoors: stencils and spray paint, dry humour and sharp questions about money, power and everyday life. It is a show to wander through slowly, and to argue about afterwards.' +
      '\n\n' +
      'Give yourself about an hour. Read the walls, take your time, and make up your own mind. Then step in front of our green screen and put yourself in the picture, in a painted tunnel or on an east London street.',
    es:
      'El arte urbano nunca fue pensado para salas silenciosas. Esta exposición trae su espíritu al interior: plantillas y pintura en aerosol, humor seco y preguntas incómodas sobre el dinero, el poder y la vida diaria. Es una muestra para recorrer sin prisa y para discutir después.' +
      '\n\n' +
      'Reserva cerca de una hora. Lee los muros, tómate tu tiempo y saca tus propias conclusiones. Luego párate frente a nuestra pantalla verde y métete en la imagen, en un túnel pintado o en una calle del este de Londres.',
  },
  highlights: [
    {
      en: 'Stencils, slogans and the craft behind street art',
      es: 'Plantillas, consignas y el oficio detrás del arte urbano',
    },
    {
      en: 'Sharp humour about money, power and everyday life',
      es: 'Humor afilado sobre el dinero, el poder y la vida diaria',
    },
    {
      en: 'Big questions about who art is for and who owns the street',
      es: 'Grandes preguntas: para quién es el arte y de quién es la calle',
    },
    {
      en: 'Step into a painted tunnel in the green-screen photo booth',
      es: 'Entra en un túnel pintado en la cabina de fotos con pantalla verde',
    },
  ],
  duration_minutes: 60,
  ages: { en: 'Best for ages 10 and up', es: 'Ideal a partir de los 10 años' },
  good_to_know: [
    {
      en: 'With a timed ticket, arrive a few minutes early. With a day ticket, come when you like on the day you chose.',
      es: 'Con entrada con hora, llega unos minutos antes. Con entrada de día, ven cuando quieras el día que elegiste.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan entrada.',
    },
    {
      en: 'Small bags only, please. Photos are welcome, without flash.',
      es: 'Solo bolsos pequeños, por favor. Puedes tomar fotos, sin flash.',
    },
    {
      en: 'The venue is step-free and has an accessible toilet.',
      es: 'El recinto no tiene escalones y cuenta con baño accesible.',
    },
  ],
  faq: [
    {
      q: {
        en: 'What is the difference between a timed ticket and a day ticket?',
        es: '¿Qué diferencia hay entre la entrada con hora y la entrada de día?',
      },
      a: {
        en: 'A timed ticket is for one entry time. A day ticket costs more and lets you walk in at any time on the day you choose, until last entry.',
        es: 'La entrada con hora vale para una hora concreta. La entrada de día cuesta más y te deja entrar a cualquier hora del día que elijas, hasta el último acceso.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reserva?' },
      a: {
        en: 'Yes. You can move it yourself up to 24 hours before your visit. After that, please ask our box office team.',
        es: 'Sí. Puedes cambiarla tú mismo hasta 24 horas antes de tu visita. Después, consulta con el equipo de taquilla.',
      },
    },
    {
      q: { en: 'Are there any extra charges at checkout?', es: '¿Hay cargos adicionales al pagar?' },
      a: {
        en: 'No. The price you see already includes the booking fee and tax.',
        es: 'No. El precio que ves ya incluye los gastos de gestión y los impuestos.',
      },
    },
  ],
  art: {
    hero: 'balloon-wall.jpg',
    card: 'graffiti-tunnel.jpg',
    tall: 'balloon-wall-tall.jpg',
    voucher: 'you-are-the-art.jpg',
  },
  tint: '#1d1b1b',
  venue: {
    name: 'Lantern Yard Warehouse',
    city: 'London',
    region: 'England',
    country: 'GB',
    address: 'Shoreditch, London',
    timezone: 'Europe/London',
    currency: 'GBP',
    locale: 'en',
    tax: { mode: 'included', rate_bps: 2000, label: { en: 'VAT', es: 'IVA' } },
  },
  run: {
    starts_in_days: -12,
    length_days: 150,
    weekly: {
      mon: [['10:00', '18:00']],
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
    day_capacity: 120,
    fee: { per_ticket: 150, display: 'included' },
    reschedule_cutoff_hours: 24,
    peak_days: [17, 18, 45, 46],
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'timed',
      price: 1950,
      weekend: 2250,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 1250,
      weekend: 1450,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 1750,
      weekend: 2050,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 1650,
      weekend: 1950,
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
      price: 6250,
      weekend: 7200,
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
      price: 2850,
      weekend: 3250,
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
      price: 3950,
      weekend: 4350,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Graffiti tunnel portrait', es: 'Retrato en el túnel de grafiti' },
      description: {
        en: 'One green-screen photo at our booth. You get one print and a digital copy by email. Choose the graffiti tunnel or any other backdrop.',
        es: 'Una foto con pantalla verde en nuestra cabina. Recibes una impresión y una copia digital por correo electrónico. Elige el túnel de grafiti o cualquier otro fondo.',
      },
      price: 1000,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'East London photo set', es: 'Set de fotos del este de Londres' },
      description: {
        en: 'Three prints on the backdrops you like best, from a cobbled street to a rooftop at dusk, plus the digital copies by email.',
        es: 'Tres impresiones con los fondos que más te gusten, de una calle empedrada a una azotea al anochecer, y las copias digitales por correo electrónico.',
      },
      price: 2200,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'Street stories audio guide', es: 'Audioguía Historias de la calle' },
      description: {
        en: 'A narrated walk through the show on your own phone, with the background to what is on the walls. Bring headphones.',
        es: 'Un recorrido narrado por la muestra en tu propio teléfono, con el contexto de lo que hay en los muros. Trae audífonos.',
      },
      price: 500,
    },
    {
      code: 'workshop',
      kind: 'experience',
      name: { en: 'Stencil workshop', es: 'Taller de plantillas' },
      description: {
        en: 'Half an hour at the workshop table. Cut your own stencil, spray it on card and take it home.',
        es: 'Media hora en la mesa del taller. Recorta tu propia plantilla, píntala con aerosol sobre cartulina y llévatela a casa.',
      },
      price: 1200,
    },
  ],
  promos: [
    {
      code: 'STENCIL10',
      label: { en: 'Stencil offer', es: 'Oferta plantilla' },
      kind: 'percent',
      value: 10,
    },
    {
      code: 'SPRAYCAN3',
      label: { en: 'Spray can saver', es: 'Descuento aerosol' },
      kind: 'amount',
      value: 300,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Design a stencil with a message', es: 'Diseña una plantilla con mensaje' },
      description: {
        en: 'Students look at how street art gets a message across in a single image, then design a stencil with a message of their own. It ties in with art and design, English and citizenship.',
        es: 'Los estudiantes observan cómo el arte urbano transmite un mensaje con una sola imagen y luego diseñan una plantilla con un mensaje propio. Se relaciona con arte y diseño, lengua y formación ciudadana.',
      },
      price_per_head: 900,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Street crew outing', es: 'Salida en grupo por el arte urbano' },
      description: {
        en: 'A shared entry time for your club, team or birthday, with a short welcome from our team at the door.',
        es: 'Una hora de entrada compartida para tu club, equipo o cumpleaños, con una breve bienvenida de nuestro equipo en la puerta.',
      },
      price_per_head: 1650,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A gift with something to say', es: 'Un regalo con mucho que decir' },
    blurb: {
      en: 'For someone who likes art with an edge. They choose the day.',
      es: 'Para alguien a quien le gusta el arte con filo. Quien lo recibe elige el día.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
