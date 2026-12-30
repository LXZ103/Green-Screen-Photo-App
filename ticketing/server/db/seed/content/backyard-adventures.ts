import type { SeedExhibition } from './types'

// Example data. The exhibition is real; the venue, dates, prices, add-ons and programmes here are invented.
const exhibition: SeedExhibition = {
  slug: 'backyard-adventures',
  name: 'Backyard Adventures',
  short: 'Backyard',
  tagline: {
    en: 'Big discoveries, right outside your door',
    es: 'Grandes hallazgos al otro lado de tu puerta',
  },
  description: {
    en: 'You do not have to travel far to find something amazing. Backyard Adventures invites you to see an ordinary yard the way a ladybug does, where every leaf is a roof and every puddle a lake. Look closer, dig deeper and meet the neighbors you never noticed.\n\nMade for young explorers and the grown-ups who follow them, this is a visit full of play. Find out what plants need, who lives under the lawn and why bees are so busy. Then go home and start your own adventure outside.',
    es: 'No hace falta viajar lejos para encontrar algo asombroso. Backyard Adventures te invita a mirar un jardín común como lo ve una mariquita, donde cada hoja es un techo y cada charco, un lago. Mira más de cerca, escarba más hondo y conoce a los vecinos que nunca habías notado.\n\nPensada para pequeños exploradores y para los grandes que los siguen, es una visita llena de juego. Descubre qué necesitan las plantas, quién vive bajo el pasto y por qué las abejas andan tan ocupadas. Después, vuelve a casa y empieza tu propia aventura al aire libre.',
  },
  highlights: [
    { en: "See the yard from a bug's point of view", es: 'Mira el jardín desde el punto de vista de un insecto' },
    { en: 'Find out who lives under the lawn', es: 'Descubre quién vive debajo del pasto' },
    { en: 'Play your way through the science of growing things', es: 'Juega con la ciencia de todo lo que crece' },
    { en: 'Shrink to snail size at the green-screen photo booth', es: 'Hazte del tamaño de un caracol en la cabina de fotos' },
  ],
  duration_minutes: 60,
  ages: { en: 'Best for ages 3 to 10', es: 'Ideal de 3 a 10 años' },
  good_to_know: [
    { en: 'Children under 4 come in free and do not need a ticket.', es: 'Los niños menores de 4 años entran gratis y no necesitan entrada.' },
    {
      en: 'Your ticket is good for one day. Arrive at any time during opening hours, up to one hour before closing.',
      es: 'Tu entrada vale para un día. Llega a cualquier hora dentro del horario, hasta una hora antes del cierre.',
    },
    {
      en: 'Children must stay with an adult at all times. Dress for play: little explorers tend to end up on the floor.',
      es: 'Los niños deben estar acompañados por un adulto en todo momento. Vengan con ropa para jugar: los pequeños exploradores suelen terminar en el suelo.',
    },
    {
      en: 'Stroller parking is by the entrance. The hall is step-free, with a quiet corner and a family restroom with changing tables.',
      es: 'Hay un espacio para dejar los cochecitos junto a la entrada. El recinto no tiene escalones y cuenta con un rincón tranquilo y un baño familiar con cambiadores.',
    },
  ],
  faq: [
    {
      q: { en: 'Do we need to book a time?', es: '¿Hay que reservar una hora?' },
      a: {
        en: 'No. Tickets are for a day. Pick your date and come whenever it suits your family, nap times included.',
        es: 'No. Las entradas son por día. Elige tu fecha y ven cuando le convenga a tu familia, siestas incluidas.',
      },
    },
    {
      q: { en: 'Can we change our date?', es: '¿Podemos cambiar la fecha?' },
      a: {
        en: 'Yes. Use the link in your confirmation email to move your visit, up to 24 hours before it starts. For refunds, please contact the box office.',
        es: 'Sí. Usa el enlace de tu correo de confirmación para mover la visita, hasta 24 horas antes de que empiece. Para reembolsos, comunícate con la taquilla.',
      },
    },
    {
      q: { en: 'Is it suitable for toddlers?', es: '¿Es apta para niños pequeños?' },
      a: {
        en: 'Yes. Little ones are welcome with an adult, and children under 4 come in free. We suggest the visit for ages 3 to 10, so older brothers and sisters will be busy too.',
        es: 'Sí. Los más pequeños son bienvenidos con un adulto, y los menores de 4 años entran gratis. Recomendamos la visita de 3 a 10 años, así que los hermanos mayores también estarán entretenidos.',
      },
    },
  ],
  art: { hero: 'treehouse.jpg', card: 'bugs-eye-view.jpg', tall: 'treehouse.jpg', voucher: 'treehouse.jpg' },
  tint: '#26291b',
  venue: {
    name: 'Birchline Exhibition Hall',
    city: 'Minneapolis',
    region: 'Minnesota',
    country: 'US',
    address: 'North Loop, Minneapolis',
    timezone: 'America/Chicago',
    currency: 'USD',
    locale: 'en',
    tax: { mode: 'none', rate_bps: 0, label: { en: 'tax', es: 'impuesto' } },
  },
  run: {
    starts_in_days: 9,
    length_days: 135,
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
    day_capacity: 450,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'day',
      price: 1600,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'day',
      price: 1200,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'Desde los 65 años' },
      access: 'day',
      price: 1400,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: { en: 'Four people, with one or two adults', es: 'Cuatro personas, con uno o dos adultos' },
      access: 'day',
      price: 5100,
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
      price: 2700,
      admits: 1,
      includes: ['photo-bugs-eye-view'],
    },
  ],
  addons: [
    {
      code: 'photo-bugs-eye-view',
      kind: 'photo_package',
      name: { en: "Bug's-eye view portrait", es: 'Retrato a vista de insecto' },
      description: {
        en: 'One green-screen photo that shrinks you down among the dandelions, next to a ladybug, a bumblebee and a snail. One print to take home and a digital copy by email.',
        es: 'Una foto con pantalla verde que te encoge entre los dientes de león, junto a una mariquita, un abejorro y un caracol. Una impresión para llevar y una copia digital por correo.',
      },
      price: 1000,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photo-backyard-set',
      kind: 'photo_package',
      name: { en: 'Backyard photo set', es: 'Set de fotos del jardín' },
      description: {
        en: 'Three prints for the fridge door: bug-sized in the grass, under the treehouse, or one of each. Every photo is also sent to your email.',
        es: 'Tres impresiones para la puerta del refrigerador: del tamaño de un insecto entre el pasto, bajo la casa del árbol o una de cada una. Todas las fotos llegan también a tu correo.',
      },
      price: 2200,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'bug-explorer-kit',
      kind: 'souvenir',
      name: { en: 'Bug explorer kit', es: 'Kit de explorador de insectos' },
      description: {
        en: 'A magnifying glass, a see-through bug viewer with air holes and a field guide to color in. Look, then let them go.',
        es: 'Una lupa, un visor transparente con agujeros para el aire y una guía de campo para colorear. Mira y después déjalos ir.',
      },
      price: 900,
    },
    {
      code: 'seed-ball-workshop',
      kind: 'experience',
      name: { en: 'Seed ball workshop', es: 'Taller de bolitas de semillas' },
      description: {
        en: 'Ten messy minutes at the potting table. Roll clay, soil and wildflower seeds into a ball to plant at home.',
        es: 'Diez minutos de manos sucias en la mesa de siembra. Amasa arcilla, tierra y semillas de flores silvestres en una bolita para plantar en casa.',
      },
      price: 500,
    },
  ],
  promos: [
    { code: 'LADYBUG10', label: { en: 'Ladybug offer', es: 'Oferta mariquita' }, kind: 'percent', value: 10 },
    { code: 'TREEHOUSE3', label: { en: 'Treehouse saver', es: 'Descuento casa del árbol' }, kind: 'amount', value: 300 },
  ],
  programmes: [
    {
      code: 'backyard-field-study',
      kind: 'school',
      name: { en: 'Count the critters: a backyard field study', es: 'Contar bichos: estudio de campo en el jardín' },
      description: {
        en: 'Your class becomes a team of field scientists. Students observe, count and sort what they find, then chart it together. Links to life science, math and early literacy.',
        es: 'La clase se convierte en un equipo de científicos de campo. Los estudiantes observan, cuentan y clasifican lo que encuentran, y luego lo grafican entre todos. Se relaciona con ciencias naturales, matemáticas y lectoescritura inicial.',
      },
      price_per_head: 900,
      min_size: 12,
    },
    {
      code: 'backyard-bunch',
      kind: 'group',
      name: { en: 'Backyard bunch outing', es: 'Salida de la pandilla del jardín' },
      description: {
        en: 'For birthday parties, playgroups, scout dens and neighborhood groups. Explore together, follow a bug hunt made for your group and see who spots the most.',
        es: 'Para cumpleaños, grupos de juego, manadas scout y grupos de vecinos. Exploren juntos, sigan una búsqueda de insectos hecha para su grupo y vean quién encuentra más.',
      },
      price_per_head: 1300,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'An adventure in their own backyard', es: 'Una aventura en su propio jardín' },
    blurb: {
      en: 'For small explorers with muddy knees and big questions. A day of play to unwrap, on a date the family picks.',
      es: 'Para pequeños exploradores con las rodillas embarradas y preguntas enormes. Un día de juego para regalar, en la fecha que elija la familia.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
