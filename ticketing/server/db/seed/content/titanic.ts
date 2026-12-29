import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'titanic',
  name: 'Titanic: The Exhibition',
  short: 'Titanic',
  tagline: {
    en: 'Step aboard the ship the world never forgot',
    es: 'Sube a bordo del barco que el mundo nunca olvidó',
  },
  description: {
    en:
      'Walk up the gangway and into 1912. This exhibition follows the Titanic from the shipyard to her first and only voyage. Room by room, you meet the people on board: the families, the crew and the dreamers who sailed for a new life.' +
      '\n\n' +
      'It is a story of ambition, courage and loss, told with care. Take it at your own pace and allow about an hour and a half. Before you leave, step in front of the green screen and take home a portrait on the grand staircase.',
    es:
      'Sube por la pasarela y entra en 1912. Esta exposición sigue al Titanic desde el astillero hasta su primer y único viaje. Sala por sala, conoces a quienes iban a bordo: las familias, la tripulación y los soñadores que zarparon en busca de una vida nueva.' +
      '\n\n' +
      'Es una historia de ambición, valor y pérdida, contada con cuidado. Recórrela a tu ritmo y reserva cerca de una hora y media. Antes de irte, párate frente a la pantalla verde y llévate un retrato en la gran escalera.',
  },
  highlights: [
    {
      en: 'Follow the ship from the shipyard to the open Atlantic',
      es: 'Sigue al barco desde el astillero hasta el Atlántico abierto',
    },
    {
      en: 'Meet the passengers and crew, from first class to third',
      es: 'Conoce a pasajeros y tripulantes, de primera a tercera clase',
    },
    {
      en: 'See how life on board changed from deck to deck',
      es: 'Descubre cómo cambiaba la vida a bordo de una cubierta a otra',
    },
    {
      en: 'Pose on the grand staircase in the green-screen photo booth',
      es: 'Posa en la gran escalera en la cabina de fotos con pantalla verde',
    },
  ],
  duration_minutes: 90,
  ages: { en: 'Best for ages 8 and up', es: 'Ideal a partir de los 8 años' },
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
      en: 'Bring small bags only. There is no cloakroom for luggage or large backpacks.',
      es: 'Trae solo bolsos pequeños. No hay guardarropa para maletas ni mochilas grandes.',
    },
    {
      en: 'The whole route is step-free. Photos are welcome, without flash.',
      es: 'Todo el recorrido es accesible, sin escalones. Puedes tomar fotos, sin flash.',
    },
  ],
  faq: [
    {
      q: { en: 'Do I need to choose a date and time?', es: '¿Tengo que elegir fecha y hora?' },
      a: {
        en: 'For most tickets, yes: you pick a day and an entry time. Entry times run every 15 minutes. If your plans may change, the flex ticket lets you come any day we are open, at any time.',
        es: 'Con la mayoría de los boletos, sí: eliges un día y una hora de entrada, con turnos cada 15 minutos. Si tus planes pueden cambiar, el boleto flexible te deja venir cualquier día que estemos abiertos, a cualquier hora.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reserva?' },
      a: {
        en: 'Yes. You can move a timed ticket yourself up to 24 hours before your entry time. After that, our box office team can help.',
        es: 'Sí. Puedes cambiar tú mismo un boleto con hora hasta 24 horas antes de tu hora de entrada. Después, el equipo de taquilla te puede ayudar.',
      },
    },
    {
      q: {
        en: 'Why is the total higher than the ticket price?',
        es: '¿Por qué el total es mayor que el precio del boleto?',
      },
      a: {
        en: 'A booking fee per ticket and amusement tax are added at checkout. You always see the full total before you pay.',
        es: 'Al pagar se suman un cargo por servicio por boleto y el impuesto al entretenimiento. Siempre ves el total completo antes de pagar.',
      },
    },
  ],
  art: {
    hero: 'grand-staircase.jpg',
    card: 'bow-at-sunset.jpg',
    tall: 'grand-staircase-tall.jpg',
    voucher: 'southampton-dock.jpg',
  },
  tint: '#2a211a',
  venue: {
    name: 'Lakeshore Exhibition Hall',
    city: 'Chicago',
    region: 'Illinois',
    country: 'US',
    address: 'South Loop, Chicago',
    timezone: 'America/Chicago',
    currency: 'USD',
    locale: 'en',
    tax: { mode: 'added', rate_bps: 900, label: { en: 'amusement tax', es: 'impuesto al entretenimiento' } },
  },
  run: {
    starts_in_days: -30,
    length_days: 180,
    weekly: {
      mon: [],
      tue: [['10:00', '18:00']],
      wed: [['10:00', '18:00']],
      thu: [['10:00', '18:00']],
      fri: [['10:00', '21:00']],
      sat: [['10:00', '21:00']],
      sun: [['10:00', '18:00']],
    },
    slot_minutes: 15,
    slot_capacity: 40,
    last_entry_minutes: 60,
    open_capacity: 4000,
    fee: { per_ticket: 250, display: 'added' },
    reschedule_cutoff_hours: 24,
    // Counted from the first day, in pairs, so at least one day of each pair is an open day whenever the examples are loaded.
    peak_days: [35, 36, 63, 64],
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'timed',
      price: 3290,
      weekend: 3690,
      peak: 3990,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 2290,
      weekend: 2590,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'timed',
      price: 2990,
      weekend: 3390,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 2790,
      weekend: 3190,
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
      price: 10490,
      weekend: 11790,
      admits: 4,
    },
    {
      code: 'flex',
      name: { en: 'Flex ticket', es: 'Boleto flexible' },
      description: {
        en: 'Come any day, any time. No date to choose.',
        es: 'Ven cualquier día, a cualquier hora. Sin elegir fecha.',
      },
      access: 'open',
      price: 4890,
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
      price: 6590,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Grand staircase portrait', es: 'Retrato en la gran escalera' },
      description: {
        en: 'One green-screen photo at our booth. You get one print and a digital copy by email. Choose the grand staircase or any other backdrop.',
        es: 'Una foto con pantalla verde en nuestra cabina. Recibes una impresión y una copia digital por correo electrónico. Elige la gran escalera o cualquier otro fondo.',
      },
      price: 1500,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'First-class photo set', es: 'Set de fotos de primera clase' },
      description: {
        en: 'Three prints on the backdrops you like best, from the bow at sunset to the dining saloon, plus the digital copies by email.',
        es: 'Tres impresiones con los fondos que más te gusten, de la proa al atardecer al salón comedor, y las copias digitales por correo electrónico.',
      },
      price: 3500,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: { en: 'Voices of the voyage audio guide', es: 'Audioguía Voces de la travesía' },
      description: {
        en: 'A narrated companion for the whole route, played on your own phone. Bring headphones.',
        es: 'Una narración que te acompaña en todo el recorrido, en tu propio celular. Trae audífonos.',
      },
      price: 700,
    },
    {
      code: 'keepsake',
      kind: 'souvenir',
      name: { en: 'Deck plan poster', es: 'Póster con los planos de cubierta' },
      description: {
        en: 'A rolled poster of the ship, deck by deck. Pick it up at the shop on your way out.',
        es: 'Un póster enrollado del barco, cubierta por cubierta. Recógelo en la tienda a la salida.',
      },
      price: 1200,
    },
  ],
  promos: [
    {
      code: 'MAIDEN10',
      label: { en: 'Maiden voyage offer', es: 'Oferta del viaje inaugural' },
      kind: 'percent',
      value: 10,
    },
    {
      code: 'STAIRCASE5',
      label: { en: 'Grand staircase saver', es: 'Descuento de la gran escalera' },
      kind: 'amount',
      value: 500,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: "Keep the ship's log", es: 'Lleva la bitácora del barco' },
      description: {
        en: 'Your class follows the voyage with a logbook in hand. Students record what they find about history, geography and the science of why ships float. Teachers get a planning sheet before the visit.',
        es: 'Tu grupo sigue la travesía con una bitácora en la mano. Los estudiantes anotan lo que descubren sobre historia, geografía y la ciencia de por qué flotan los barcos. Los docentes reciben una guía antes de la visita.',
      },
      price_per_head: 1400,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'First-class outing', es: 'Salida en primera clase' },
      description: {
        en: 'A shared entry time for your club, company or birthday party, with a welcome from our team as you come aboard.',
        es: 'Una hora de entrada compartida para tu club, empresa o fiesta de cumpleaños, con una bienvenida de nuestro equipo al subir a bordo.',
      },
      price_per_head: 2700,
      min_size: 12,
    },
  ],
  voucher: {
    title: { en: 'A passage aboard the Titanic', es: 'Un pasaje a bordo del Titanic' },
    blurb: {
      en: 'Give a visit they will remember. They choose the day; the ship is waiting.',
      es: 'Regala una visita para recordar. Quien lo recibe elige el día; el barco espera.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
