import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
// This run sells day tickets only: no entry times. The slot settings are there because the shape asks for them.
const exhibition: SeedExhibition = {
  slug: 'ice-dinosaurs',
  name: 'Ice Dinosaurs: The Lost World of the Alaskan Arctic',
  short: 'Ice Dinosaurs',
  tagline: {
    en: 'Dinosaurs that lived through the long polar night',
    es: 'Dinosaurios que vivieron la larga noche polar',
  },
  description: {
    en:
      'Dinosaurs did not only live in steamy jungles. Some seventy million years ago, herds of them walked the far north of Alaska, through snow, cold and months of winter darkness. This exhibition tells the story of that lost Arctic world.' +
      '\n\n' +
      'Find out how they stayed warm, what they ate and how scientists dig their bones out of frozen ground. Allow about 45 minutes, then stand under the northern lights at the green screen, with a herd passing right behind you.',
    es:
      'Los dinosaurios no vivieron solo en selvas calurosas. Hace unos setenta millones de años, manadas enteras recorrían el extremo norte de Alaska, entre nieve, frío y meses de oscuridad invernal. Esta exposición cuenta la historia de ese mundo ártico perdido.' +
      '\n\n' +
      'Descubre cómo conservaban el calor, qué comían y cómo los científicos sacan sus huesos del suelo congelado. Reserva unos 45 minutos y, al final, párate bajo la aurora boreal en la pantalla verde, con una manada pasando justo detrás de ti.',
  },
  highlights: [
    {
      en: 'Meet the dinosaurs that lived in the ancient Arctic',
      es: 'Conoce a los dinosaurios que vivieron en el Ártico antiguo',
    },
    {
      en: 'Find out how they got through months of winter darkness',
      es: 'Descubre cómo pasaban meses de oscuridad invernal',
    },
    {
      en: 'See how fossils are dug out of frozen ground',
      es: 'Mira cómo se sacan los fósiles del suelo congelado',
    },
    {
      en: 'Stand under the northern lights at the green screen',
      es: 'Párate bajo la aurora boreal en la pantalla verde',
    },
  ],
  duration_minutes: 45,
  ages: { en: 'All ages', es: 'Para todas las edades' },
  good_to_know: [
    {
      en: 'Your ticket is for a day, not a time. Come in whenever you like until last entry, one hour before closing.',
      es: 'Tu entrada es para un día, no para una hora. Ven cuando quieras hasta el último acceso, una hora antes del cierre.',
    },
    {
      en: 'Children under 4 come in free and do not need a ticket.',
      es: 'Los menores de 4 años entran gratis y no necesitan entrada.',
    },
    {
      en: 'There are coat racks by the entrance for winter gear. Please keep bags with you.',
      es: 'Hay percheros junto a la entrada para la ropa de invierno. Por favor, lleva tus bolsos contigo.',
    },
    {
      en: 'The route is step-free. Photos and videos are welcome.',
      es: 'El recorrido es accesible, sin escalones. Puedes tomar fotos y videos.',
    },
  ],
  faq: [
    {
      q: { en: 'Do I need to choose an entry time?', es: '¿Tengo que elegir una hora de entrada?' },
      a: {
        en: 'No. Every ticket is a day ticket. Choose your day and come in at any time before last entry.',
        es: 'No. Todas las entradas son de día. Elige tu día y entra a cualquier hora antes del último acceso.',
      },
    },
    {
      q: { en: 'Can I change the day on my ticket?', es: '¿Puedo cambiar el día de mi entrada?' },
      a: {
        en: 'Yes, with our help. Ask the box office team and they will move your ticket to another day.',
        es: 'Sí, con nuestra ayuda. Pide al equipo de taquilla que pase tu entrada a otro día.',
      },
    },
    {
      q: { en: 'Is tax added to the price?', es: '¿Se suman impuestos al precio?' },
      a: {
        en: 'No. The price you see is the price you pay, with no tax and no booking fee.',
        es: 'No. El precio que ves es el que pagas, sin impuestos ni gastos de gestión.',
      },
    },
  ],
  art: {
    hero: 'northern-lights-herd.jpg',
    card: 'frozen-river.jpg',
    tall: 'northern-lights-herd.jpg',
    voucher: 'northern-lights-herd.jpg',
  },
  tint: '#232a30',
  venue: {
    name: 'Nunatak Exhibition Hall',
    city: 'Anchorage',
    region: 'Alaska',
    country: 'US',
    address: 'Midtown, Anchorage',
    timezone: 'America/Anchorage',
    currency: 'USD',
    locale: 'en',
    tax: { mode: 'none', rate_bps: 0, label: { en: 'tax', es: 'impuesto' } },
  },
  run: {
    starts_in_days: -17,
    length_days: 120,
    weekly: {
      mon: [],
      tue: [['10:00', '18:00']],
      wed: [['10:00', '18:00']],
      thu: [['10:00', '18:00']],
      fri: [['10:00', '20:00']],
      sat: [['10:00', '20:00']],
      sun: [['12:00', '18:00']],
    },
    slot_minutes: 30,
    slot_capacity: 60,
    last_entry_minutes: 60,
    day_capacity: 600,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: null,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'day',
      price: 1900,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'day',
      price: 1300,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'day',
      price: 1600,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: {
        en: 'Four people: at least one child and no more than two adults',
        es: 'Cuatro personas: al menos un niño y no más de dos adultos',
      },
      access: 'day',
      price: 6100,
      admits: 4,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Come at any time on the day you choose and go straight to the front of the line.',
        es: 'Ven a cualquier hora del día que elijas y pasa directo al frente de la fila.',
      },
      access: 'day',
      price: 3200,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Northern lights portrait', es: 'Retrato bajo la aurora boreal' },
      description: {
        en: 'One green-screen photo at our booth. You get one print and a digital copy by email. Choose the northern lights or the frozen river.',
        es: 'Una foto con pantalla verde en nuestra cabina. Recibes una impresión y una copia digital por correo electrónico. Elige la aurora boreal o el río congelado.',
      },
      price: 1200,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Arctic herd photo set', es: 'Set de fotos de la manada ártica' },
      description: {
        en: 'Three prints for the whole herd, under the northern lights or beside the frozen river, plus the digital copies by email.',
        es: 'Tres impresiones para toda la manada, bajo la aurora boreal o junto al río congelado, y las copias digitales por correo electrónico.',
      },
      price: 2800,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'lab',
      kind: 'experience',
      name: { en: 'Fossil lab session', es: 'Sesión en el laboratorio de fósiles' },
      description: {
        en: 'Fifteen minutes at the prep bench. Clean a fossil cast with a brush and a pick, then take it home.',
        es: 'Quince minutos en la mesa de preparación. Limpia una réplica de fósil con brocha y punzón, y llévatela a casa.',
      },
      price: 700,
    },
  ],
  promos: [
    {
      code: 'ICEDINO15',
      label: { en: 'Ice dinosaur offer', es: 'Oferta dinosaurios del hielo' },
      kind: 'percent',
      value: 15,
    },
    {
      code: 'FROZENRIVER3',
      label: { en: 'Frozen river saver', es: 'Descuento río congelado' },
      kind: 'amount',
      value: 300,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: {
        en: 'Follow a herd through an Arctic year',
        es: 'Sigue a una manada durante un año ártico',
      },
      description: {
        en: 'Students follow a herd through an Arctic year, from summer light to winter dark, and work out how it found food and kept warm. It ties in with earth science, biology and Alaska studies.',
        es: 'Los estudiantes siguen a una manada durante un año ártico, de la luz del verano a la oscuridad del invierno, y deducen cómo encontraba comida y conservaba el calor. Se relaciona con ciencias de la Tierra, biología y estudios de Alaska.',
      },
      price_per_head: 900,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'Polar night party', es: 'Fiesta de la noche polar' },
      description: {
        en: 'One visit day for your whole club, team or birthday party, with a welcome from our team at the door.',
        es: 'Un día de visita para todo tu club, equipo o fiesta de cumpleaños, con una bienvenida de nuestro equipo en la puerta.',
      },
      price_per_head: 1500,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A day in the lost Arctic', es: 'Un día en el Ártico perdido' },
    blurb: {
      en: 'For dinosaur fans of every age. They choose the day.',
      es: 'Para fans de los dinosaurios de todas las edades. Quien lo recibe elige el día.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
