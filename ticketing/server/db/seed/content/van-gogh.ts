import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
// This venue's store opens in Spanish, so the Spanish here is Mexico's. Tickets, fees and the phone have the shop's own words: entradas, gastos de gestión, teléfono.
const exhibition: SeedExhibition = {
  slug: 'van-gogh',
  name: 'Imagine Van Gogh',
  short: 'Van Gogh',
  tagline: {
    en: 'Step inside the paintings of Van Gogh',
    es: 'Entra en las pinturas de Van Gogh',
  },
  description: {
    en:
      'Here the paintings do not hang on a wall. They rise around you. Sunflowers, wheat fields and starry skies fill the room from floor to ceiling, and every brushstroke is close enough to follow. It is Van Gogh at a scale you can walk through.' +
      '\n\n' +
      'Wander as you please. Sit, stroll or simply stand still and let the colors move past. Most guests stay about an hour. On your way out, step into a starry night of your own at the green-screen photo booth and take it home.',
    es:
      'Aquí las pinturas no cuelgan de una pared: se levantan a tu alrededor. Girasoles, campos de trigo y cielos estrellados llenan la sala del piso al techo, y cada pincelada queda tan cerca que puedes seguirla. Es Van Gogh a una escala que se puede caminar.' +
      '\n\n' +
      'Recorre la sala a tu gusto. Siéntate, pasea o quédate quieto y deja que los colores pasen frente a ti. La mayoría de los visitantes se queda cerca de una hora. Al salir, entra en tu propia noche estrellada en la cabina de fotos y llévatela a casa.',
  },
  highlights: [
    {
      en: 'Walk among sunflowers, wheat fields and starry skies',
      es: 'Camina entre girasoles, campos de trigo y cielos estrellados',
    },
    {
      en: 'See every brushstroke at a size you can step into',
      es: 'Mira cada pincelada a un tamaño en el que puedes entrar',
    },
    {
      en: 'Sit down and let the colors move around you',
      es: 'Siéntate y deja que los colores se muevan a tu alrededor',
    },
    {
      en: 'Stand in your own starry night at the green-screen photo booth',
      es: 'Vive tu propia noche estrellada en la cabina de fotos',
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
      en: 'The room is dark, with moving light. Strollers and wheelchairs are welcome.',
      es: 'La sala es oscura y tiene luces en movimiento. Las carriolas y las sillas de ruedas son bienvenidas.',
    },
    {
      en: 'Photos and videos are welcome, without flash. Please leave large bags at home.',
      es: 'Puedes tomar fotos y videos, sin flash. Por favor, deja en casa las bolsas y mochilas grandes.',
    },
  ],
  faq: [
    {
      q: { en: 'How long can I stay?', es: '¿Cuánto tiempo puedo quedarme?' },
      a: {
        en: 'As long as you like, until closing time. Most guests stay about an hour.',
        es: 'El tiempo que quieras, hasta el cierre. La mayoría se queda cerca de una hora.',
      },
    },
    {
      q: { en: 'What is the day ticket?', es: '¿Qué es la entrada de día?' },
      a: {
        en: 'It costs a little more and has no entry time. Choose your day and walk in whenever you like, until last entry.',
        es: 'Cuesta un poco más y no tiene horario de entrada. Elige tu día y entra cuando quieras, hasta el último acceso.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reservación?' },
      a: {
        en: 'Yes. You can move it yourself up to 24 hours before your visit. After that, ask at the box office.',
        es: 'Sí. Puedes cambiarla tú mismo hasta 24 horas antes de tu visita. Después, pregunta en taquilla.',
      },
    },
  ],
  art: {
    hero: 'starry-night.jpg',
    card: 'sunflowers.jpg',
    tall: 'starry-night.jpg',
    voucher: 'cafe-terrace.jpg',
  },
  tint: '#11181e',
  venue: {
    name: 'Foro Añil',
    city: 'Mexico City',
    country: 'MX',
    address: 'Roma Norte, Mexico City',
    timezone: 'America/Mexico_City',
    currency: 'MXN',
    locale: 'es',
    tax: { mode: 'included', rate_bps: 1600, label: { en: 'VAT', es: 'IVA' } },
  },
  run: {
    starts_in_days: -36,
    length_days: 200,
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
    slot_capacity: 70,
    last_entry_minutes: 60,
    day_capacity: 150,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
    // Counted from the first day, in pairs, so at least one day of each pair is an open day whenever the examples are loaded.
    peak_days: [41, 42, 69, 70],
  },
  // Mexican pesos are shown without centavos, so every amount here ends in 00.
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 59', es: 'De 13 a 59 años' },
      access: 'timed',
      price: 39000,
      weekend: 45000,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 26000,
      weekend: 30000,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 60 and over', es: 'A partir de 60 años' },
      access: 'timed',
      price: 33000,
      weekend: 38000,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 31000,
      weekend: 36000,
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
      price: 125000,
      weekend: 144000,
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
      price: 56000,
      weekend: 65000,
      admits: 1,
    },
    {
      code: 'vip',
      name: { en: 'VIP', es: 'VIP' },
      description: {
        en: 'Come at any time on the day you choose and go straight to the front of the line.',
        es: 'Ven a cualquier hora del día que elijas y pasa directo al frente de la fila.',
      },
      access: 'day',
      price: 73000,
      weekend: 82000,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Starry night portrait', es: 'Retrato en la noche estrellada' },
      description: {
        en: 'One green-screen photo at our booth. You get one print and a digital copy by email. Choose the starry night or any other backdrop.',
        es: 'Una foto con pantalla verde en nuestra cabina. Recibes una impresión y una copia digital por correo electrónico. Elige la noche estrellada o cualquier otro fondo.',
      },
      price: 15000,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: 'Sunflower photo set', es: 'Paquete de fotos Girasoles' },
      description: {
        en: 'Three prints on the backdrops you like best, from the sunflower fields to the café terrace, plus the digital copies by email.',
        es: 'Tres impresiones con los fondos que más te gusten, de los campos de girasoles a la terraza del café, y las copias digitales por correo electrónico.',
      },
      price: 35000,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio',
      kind: 'audio_guide',
      name: {
        en: 'The story behind the colors audio guide',
        es: 'Audioguía La historia detrás de los colores',
      },
      description: {
        en: 'The life of Van Gogh and the places he painted, told on your own phone. Bring headphones.',
        es: 'La vida de Van Gogh y los lugares que pintó, contados en tu propio teléfono. Trae audífonos.',
      },
      price: 8000,
    },
    {
      code: 'keepsake',
      kind: 'souvenir',
      name: { en: 'Sunflower seeds to plant', es: 'Semillas de girasol para sembrar' },
      description: {
        en: 'A packet of sunflower seeds with planting notes, so a little of the visit can grow at home.',
        es: 'Un sobre de semillas de girasol con instrucciones de siembra, para que un poco de la visita crezca en casa.',
      },
      price: 6000,
    },
  ],
  promos: [
    {
      code: 'VINCENT10',
      label: { en: 'Vincent offer', es: 'Oferta Vincent' },
      kind: 'percent',
      value: 10,
    },
    {
      code: 'ESTRELLADA50',
      label: { en: 'Starry night saver', es: 'Descuento noche estrellada' },
      kind: 'amount',
      value: 5000,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Paint a starry sky', es: 'Pinta un cielo estrellado' },
      description: {
        en: 'Students look closely at how Van Gogh used color and brushwork, then draw a starry sky of their own. It connects with art, history and language class.',
        es: 'El grupo observa de cerca cómo usaba Van Gogh el color y la pincelada, y después dibuja su propio cielo estrellado. Se relaciona con Artes, Historia y Español.',
      },
      price_per_head: 22000,
      min_size: 20,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: 'An afternoon among the sunflowers', es: 'Una tarde entre girasoles' },
      description: {
        en: 'A shared entry time for friends, companies and birthdays, with a welcome from our team at the door.',
        es: 'Un horario de entrada compartido para grupos de amigos, empresas y cumpleaños, con una bienvenida de nuestro equipo en la puerta.',
      },
      price_per_head: 33000,
      min_size: 15,
    },
  ],
  voucher: {
    title: { en: 'A night full of stars', es: 'Una noche llena de estrellas' },
    blurb: {
      en: 'Give an hour inside the paintings of Van Gogh. They choose the day.',
      es: 'Regala una hora dentro de las pinturas de Van Gogh. Quien lo recibe elige el día.',
    },
    amounts: [50000, 100000, 150000, 200000],
  },
}

export default exhibition
