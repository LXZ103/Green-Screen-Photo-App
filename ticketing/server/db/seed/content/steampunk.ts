import type { SeedExhibition } from './types'

// Example content. The exhibition is real; the venue, dates, prices, add-ons and programmes are invented so the platform can be tried.
const exhibition: SeedExhibition = {
  slug: 'steampunk',
  name: 'Discover Steampunk: A Fantastical Hands-On Adventure',
  short: 'Steampunk',
  tagline: {
    en: 'Gears, steam and wild ideas you can get your hands on',
    es: 'Engranajes, vapor e ideas audaces para tocar y probar',
  },
  description: {
    en:
      'What if the future had been built from brass, steam and clockwork? Discover Steampunk is a hands-on world of gears, gauges and grand ideas, inspired by the age when inventors and storytellers first dreamed of airships and voyages under the sea.' +
      '\n\n' +
      'Tinker, test and see what happens. The galleries mix real science with tall tales, so children can experiment while adults enjoy the craft and the detail. Come curious, stay as long as you like, and leave with an invention or two of your own in mind.',
    es:
      '¿Y si el futuro se hubiera construido con latón, vapor y mecanismos de relojería? Discover Steampunk es un mundo para explorar con las manos, lleno de engranajes, manómetros y grandes ideas, inspirado en la época en que inventores y narradores soñaron por primera vez con dirigibles y viajes bajo el mar.' +
      '\n\n' +
      'Arma, prueba y mira qué pasa. Las salas mezclan ciencia real con historias fantásticas, así que los niños experimentan mientras los adultos disfrutan del oficio y los detalles. Ven con curiosidad, quédate el tiempo que quieras y sal con un par de inventos propios en la cabeza.',
  },
  highlights: [
    {
      en: 'Hands-on stations full of gears, levers and moving parts',
      es: 'Estaciones para tocar, con engranajes, palancas y piezas móviles',
    },
    {
      en: 'The real science behind steam, pressure and clockwork',
      es: 'La ciencia real detrás del vapor, la presión y la relojería',
    },
    {
      en: 'Fantastical machines inspired by stories of invention',
      es: 'Máquinas fantásticas inspiradas en historias de inventos',
    },
    {
      en: 'A portrait at the airship dock in the green-screen photo booth',
      es: 'Un retrato en el muelle de dirigibles, en la cabina de fotos',
    },
  ],
  duration_minutes: 90,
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
      en: 'Many stations are at child height. Closed shoes are a good idea for busy hands and feet.',
      es: 'Muchas estaciones están a la altura de los niños. Conviene usar zapatos cerrados para tanta actividad.',
    },
    {
      en: 'The hall is step-free, with a quiet corner and seating for anyone who needs a break.',
      es: 'La sala es accesible, sin escalones, y tiene un rincón tranquilo con asientos para quien necesite una pausa.',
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
        en: 'Yes. You can move it yourself up to 24 hours before opening time on the day of your visit. After that, ask our box office team.',
        es: 'Sí. Puedes cambiarlo por tu cuenta hasta 24 horas antes de la hora de apertura del día de tu visita. Después, consulta con el equipo de taquilla.',
      },
    },
    {
      q: { en: 'Is it only for children?', es: '¿Es solo para niños?' },
      a: {
        en: 'No. Children love the hands-on stations, and adults tend to linger over the craft and the ideas. Come as a family or on your own.',
        es: 'No. A los niños les encantan las estaciones para tocar, y los adultos suelen quedarse mirando los detalles y las ideas. Ven en familia o por tu cuenta.',
      },
    },
  ],
  art: {
    hero: 'workshop.jpg',
    card: 'airship-dock.jpg',
    tall: 'workshop.jpg',
    voucher: 'workshop.jpg',
  },
  tint: '#16130f',
  venue: {
    name: 'Copperline Exhibition Hall',
    city: 'Portland',
    region: 'Oregon',
    country: 'US',
    address: 'Central Eastside, Portland',
    timezone: 'America/Los_Angeles',
    currency: 'USD',
    locale: 'en',
    tax: { mode: 'none', rate_bps: 0, label: { en: 'tax', es: 'impuesto' } },
  },
  run: {
    starts_in_days: -24,
    length_days: 126,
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
    day_capacity: 500,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'day',
      price: 2100,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'day',
      price: 1400,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'A partir de 65 años' },
      access: 'day',
      price: 1800,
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
      price: 6700,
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
      price: 3400,
      admits: 1,
      includes: ['portrait'],
    },
  ],
  addons: [
    {
      code: 'portrait',
      kind: 'photo_package',
      name: { en: 'Airship dock portrait', es: 'Retrato en el muelle de dirigibles' },
      description: {
        en: 'One green-screen photo at our booth, on a rooftop dock at sunset with an airship moored behind you. You get one print and a digital copy by email. You can choose the steam workshop instead.',
        es: 'Una foto con pantalla verde en nuestra cabina, en un muelle sobre los tejados al atardecer, con un dirigible amarrado detrás de ti. Recibes una impresión y una copia digital por correo electrónico. Si prefieres, elige el taller de vapor.',
      },
      price: 1200,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photoset',
      kind: 'photo_package',
      name: { en: "Tinkerer's album", es: 'Álbum del inventor' },
      description: {
        en: 'Three prints for the whole family, at the airship dock, in the steam workshop or both, plus the digital copies by email.',
        es: 'Tres impresiones para toda la familia, en el muelle de dirigibles, en el taller de vapor o en ambos, y las copias digitales por correo electrónico.',
      },
      price: 2800,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'keepsake',
      kind: 'souvenir',
      name: { en: 'Brass-rim goggles', es: 'Gafas de inventor con aro de latón' },
      description: {
        en: 'A pair of costume goggles to wear around the galleries and in your photo. One size, with an adjustable strap. Pick them up at the entrance before you go in.',
        es: 'Unas gafas de disfraz para usar en las salas y en tu foto. Talla única, con correa ajustable. Recógelas en la entrada antes de pasar.',
      },
      price: 900,
    },
    {
      code: 'lab',
      kind: 'experience',
      name: { en: 'Gear lab workshop', es: 'Taller de engranajes' },
      description: {
        en: 'Thirty minutes at the workbench with a guide. Build a small machine from gears and cranks, then take it home.',
        es: 'Treinta minutos en la mesa de trabajo con un guía. Arma una pequeña máquina con engranajes y manivelas, y llévatela a casa.',
      },
      price: 800,
    },
  ],
  promos: [
    {
      code: 'GEARS15',
      label: { en: 'Gear up offer', es: 'Oferta de engranajes' },
      kind: 'percent',
      value: 15,
    },
    {
      code: 'AIRSHIP5',
      label: { en: 'Airship saver', es: 'Descuento dirigible' },
      kind: 'amount',
      value: 500,
    },
  ],
  programmes: [
    {
      code: 'school',
      kind: 'school',
      name: { en: 'Build a contraption', es: 'Construye un artefacto' },
      description: {
        en: 'Teams plan, build and test a simple machine at the workbench, then explain how it moves. It fits well with science, technology, engineering, art and math. Teachers get a guide before the visit.',
        es: 'En equipos, planean, arman y prueban una máquina sencilla en la mesa de trabajo, y luego explican cómo se mueve. Encaja con ciencias, tecnología, ingeniería, arte y matemáticas. Los docentes reciben una guía antes de la visita.',
      },
      price_per_head: 1200,
      min_size: 15,
    },
    {
      code: 'group',
      kind: 'group',
      name: { en: "Tinkerers' outing", es: 'Salida de inventores' },
      description: {
        en: 'A day out for your club, company or birthday party, with a welcome from our team and a table set aside for your group.',
        es: 'Una salida para tu club, empresa o fiesta de cumpleaños, con una bienvenida de nuestro equipo y una mesa reservada para el grupo.',
      },
      price_per_head: 1700,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'A key to the workshop', es: 'Una llave del taller' },
    blurb: {
      en: 'For someone who takes things apart to see how they work. They pick the day.',
      es: 'Para alguien que desarma las cosas para ver cómo funcionan. Quien lo recibe elige el día.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
