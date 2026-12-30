import type { SeedExhibition } from './types'

// Example data. The exhibition is real; the venue, dates, prices, add-ons and programmes here are invented.
const exhibition: SeedExhibition = {
  slug: 'food',
  name: 'Food: Science, Culture, and Cuisine',
  short: 'Food',
  tagline: {
    en: 'Why we eat what we eat',
    es: 'Por qué comemos lo que comemos',
  },
  description: {
    en: 'Everything on your plate has a story. Food: Science, Culture, and Cuisine follows it from seed and soil to market stall, kitchen and table. It is for anyone who has wondered why bread rises, why chillies burn, or how a handful of ingredients became thousands of dishes.\n\nCome hungry for ideas. Look closely, compare and guess your way through the hall, swap opinions on what belongs in a proper family recipe, and see your own kitchen differently when you get home. It is a sociable visit, best shared with others.',
    es: 'Todo lo que hay en tu plato tiene una historia. Food: Science, Culture, and Cuisine la sigue de la semilla a la mesa. Es para quien se ha preguntado por qué sube el pan, por qué pica la guindilla o cómo unos pocos ingredientes dieron lugar a miles de platos.\n\nVen con hambre de ideas. Mira de cerca, compara y adivina por toda la sala, discute qué lleva de verdad la receta de casa y verás tu propia cocina con otros ojos al volver. Es una visita para compartir, mejor en buena compañía.',
  },
  highlights: [
    { en: 'Follow an ingredient from the field to your fork', es: 'Sigue un ingrediente del campo a tu tenedor' },
    { en: 'Find out how your senses shape what you taste', es: 'Descubre cómo tus sentidos deciden a qué sabe la comida' },
    { en: 'Compare kitchens, tools and table manners across cultures', es: 'Compara cocinas, utensilios y modales de distintas culturas' },
    { en: 'Pose in a grand kitchen at the green-screen photo booth', es: 'Posa en una gran cocina en el fotomatón con pantalla verde' },
  ],
  duration_minutes: 75,
  ages: { en: 'All ages', es: 'Para todos los públicos' },
  good_to_know: [
    { en: 'Children under 4 come in free and do not need a ticket.', es: 'Los menores de 4 años entran gratis y no necesitan entrada.' },
    {
      en: 'With a timed ticket, arrive during your 30-minute entry time. With a day ticket, come in whenever you like, up to one hour before closing.',
      es: 'Con entrada con hora, llega dentro de tu franja de 30 minutos. Con entrada de día, entra cuando quieras, hasta una hora antes del cierre.',
    },
    {
      en: 'Please do not bring your own food or drink into the hall. If you have an allergy, tell our team before a tasting.',
      es: 'No se puede entrar con comida ni bebida. Si tienes alguna alergia, avisa a nuestro equipo antes de la cata.',
    },
    {
      en: 'The whole route is step-free. There is a cloakroom for bags and strollers, and photos without flash are welcome.',
      es: 'Todo el recorrido es accesible y sin escalones. Hay consigna para bolsas y cochecitos, y se pueden hacer fotos sin flash.',
    },
  ],
  faq: [
    {
      q: {
        en: 'What is the difference between a timed ticket and a day ticket?',
        es: '¿Qué diferencia hay entre la entrada con hora y la entrada de día?',
      },
      a: {
        en: 'A timed ticket lets you in during the 30-minute window you choose. A day ticket costs a little more and lets you in at any time on your chosen day. Once inside, both let you stay until closing.',
        es: 'La entrada con hora te permite entrar en la franja de 30 minutos que elijas. La entrada de día cuesta algo más y te deja entrar a cualquier hora del día elegido. Una vez dentro, con las dos puedes quedarte hasta el cierre.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reserva?' },
      a: {
        en: 'Yes. You can move it yourself up to 24 hours before your visit, to any date at the same price or lower, using the link in your confirmation email. For a dearer date or a refund, please ask at the box office.',
        es: 'Sí. Puedes cambiarla tú mismo hasta 24 horas antes de la visita, a cualquier fecha del mismo precio o más barata, desde el enlace del correo de confirmación. Para una fecha más cara o una devolución, consulta en taquilla.',
      },
    },
    {
      q: { en: 'Is there anything to eat?', es: '¿Se puede comer en la exposición?' },
      a: {
        en: 'The exhibition is about food, but it is not a restaurant. If you would like a taste, add the five tastes session when you book.',
        es: 'La exposición trata sobre la comida, pero no es un restaurante. Si quieres probar algo, añade la cata de los cinco sabores al hacer tu reserva.',
      },
    },
  ],
  art: { hero: 'grand-kitchen.jpg', card: 'market-hall.jpg', tall: 'grand-kitchen.jpg', voucher: 'grand-kitchen.jpg' },
  tint: '#28231e',
  venue: {
    name: 'Nau Marinada',
    city: 'Barcelona',
    country: 'ES',
    address: 'Poblenou, Barcelona',
    timezone: 'Europe/Madrid',
    currency: 'EUR',
    locale: 'es',
    tax: { mode: 'included', rate_bps: 1000, label: { en: 'VAT', es: 'IVA' } },
  },
  run: {
    starts_in_days: -12,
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
    slot_minutes: 30,
    slot_capacity: 60,
    last_entry_minutes: 60,
    day_capacity: 150,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
    peak_days: [16, 23, 24, 45],
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'timed',
      price: 1650,
      weekend: 1850,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Infantil' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 1100,
      weekend: 1250,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Sénior' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 1350,
      weekend: 1550,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con carné de estudiante en vigor' },
      access: 'timed',
      price: 1250,
      weekend: 1450,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: { en: 'Four people, with one or two adults', es: 'Cuatro personas, con uno o dos adultos' },
      access: 'timed',
      price: 5300,
      weekend: 5900,
      admits: 4,
    },
    {
      code: 'day',
      name: { en: 'Day ticket', es: 'Entrada de día' },
      description: { en: 'Come in at any time on the day you choose', es: 'Entra a cualquier hora el día que elijas' },
      access: 'day',
      price: 2400,
      weekend: 2700,
      admits: 1,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Come at any time on the day you choose and go straight to the front of the line.',
        es: 'Ven a cualquier hora del día que elijas y pasa directo al principio de la cola.',
      },
      access: 'day',
      price: 3350,
      weekend: 3650,
      admits: 1,
      includes: ['photo-grand-kitchen'],
    },
  ],
  addons: [
    {
      code: 'photo-grand-kitchen',
      kind: 'photo_package',
      name: { en: 'Grand kitchen portrait', es: 'Retrato en la gran cocina' },
      description: {
        en: 'One green-screen photo in a grand old kitchen, among copper pans and a chequered floor. One print to take home and a digital copy by email.',
        es: 'Una foto con pantalla verde en una gran cocina de las de antes, entre cacerolas de cobre y suelo de damero. Una copia impresa para llevar y otra digital por correo electrónico.',
      },
      price: 800,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photo-market-day',
      kind: 'photo_package',
      name: { en: 'Market day photo set', es: 'Pack de fotos de día de mercado' },
      description: {
        en: 'Three prints to pass round the table: in the grand kitchen, under the glass roof of the market hall, or both. Every photo also arrives by email.',
        es: 'Tres copias impresas para repartir en la mesa: en la gran cocina, bajo la cubierta de cristal del mercado o en los dos sitios. Todas las fotos llegan también por correo electrónico.',
      },
      price: 1800,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'five-tastes',
      kind: 'experience',
      name: { en: 'Five tastes session', es: 'Cata de los cinco sabores' },
      description: {
        en: 'A guided 20-minute tasting at the long table. Try five small bites, one for each basic taste, and find out what your tongue is really telling you. An allergen list is available at the desk.',
        es: 'Una cata guiada de 20 minutos en la mesa larga. Prueba cinco bocados, uno por cada sabor básico, y descubre qué te cuenta de verdad la lengua. La lista de alérgenos está disponible en el mostrador.',
      },
      price: 900,
    },
    {
      code: 'recipe-cards',
      kind: 'souvenir',
      name: { en: 'Illustrated recipe cards', es: 'Fichas de recetas ilustradas' },
      description: {
        en: 'A boxed set of illustrated recipe cards, with space on the back to write down the dishes your own family makes.',
        es: 'Una caja de fichas de recetas ilustradas, con espacio al dorso para apuntar los platos que se hacen en tu casa.',
      },
      price: 700,
    },
  ],
  promos: [
    { code: 'MERCADO15', label: { en: 'Market day offer', es: 'Oferta día de mercado' }, kind: 'percent', value: 15 },
    { code: 'SOBREMESA3', label: { en: 'Sobremesa saver', es: 'Descuento de sobremesa' }, kind: 'amount', value: 300 },
  ],
  programmes: [
    {
      code: 'field-to-plate',
      kind: 'school',
      name: { en: 'From field to plate: a class investigation', es: 'Del campo al plato: una investigación para la clase' },
      description: {
        en: 'Your class traces an everyday food back to where it began. Pupils weigh, measure, smell and compare, then plan a balanced menu together. Links to science, geography and healthy living.',
        es: 'La clase sigue el rastro de un alimento de todos los días hasta su origen. El alumnado pesa, mide, huele y compara, y después diseña en grupo un menú equilibrado. Enlaza con ciencias naturales, geografía y hábitos saludables.',
      },
      price_per_head: 900,
      min_size: 15,
    },
    {
      code: 'table-for-ten',
      kind: 'group',
      name: { en: 'Table for ten', es: 'Mesa para diez' },
      description: {
        en: 'For groups of friends, companies and birthdays with an appetite. Visit together, compete in the smell and taste challenges and settle the great debates: with onion or without.',
        es: 'Para grupos de amigos, empresas y cumpleaños con apetito. Visitad la exposición juntos, competid en los retos de olfato y sabor y zanjad los grandes debates: con cebolla o sin cebolla.',
      },
      price_per_head: 1300,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A seat at the table', es: 'Un sitio en la mesa' },
    blurb: {
      en: 'For the cook, the eater and the one who always asks what is in it. A visit to share, on the day they choose.',
      es: 'Para quien cocina, para quien come y para quien siempre pregunta qué lleva. Una visita para compartir, el día que prefiera.',
    },
    amounts: [2000, 3000, 5000, 10000],
  },
}

export default exhibition
