import type { SeedExhibition } from './types'

// Example data. The exhibition is real; the venue, dates, prices, add-ons and programmes here are invented.
const exhibition: SeedExhibition = {
  slug: 'cats-and-dogs',
  name: 'Cats & Dogs',
  short: 'Cats & Dogs',
  tagline: {
    en: 'See the world the way they do',
    es: 'Mira el mundo como lo ven ellos',
  },
  description: {
    en: 'They share our sofas and steal our hearts, but how well do we really know them? Cats & Dogs invites you to imagine the world through their senses: what a dog hears, how a room looks to a cat, and what a wagging tail is saying.\n\nIt is a playful visit for pet people of every age, and for anyone thinking of becoming one. Play, compare and guess your way through the hall, then go home and look at your own four-legged friend with fresh eyes.',
    es: 'Comparten nuestro sofá y nos roban el corazón, pero ¿qué tanto los conocemos de verdad? Cats & Dogs te invita a imaginar el mundo a través de sus sentidos: lo que oye un perro, cómo ve un gato una habitación y qué quiere decir una cola que se mueve.\n\nEs una visita llena de juego para amantes de las mascotas de cualquier edad, y para quien esté pensando en tener una. Juega, compara y adivina a lo largo del recorrido, y luego vuelve a casa a mirar con otros ojos a tu amigo de cuatro patas.',
  },
  highlights: [
    { en: 'Imagine the world through the senses of a cat and a dog', es: 'Imagina el mundo con los sentidos de un gato y de un perro' },
    { en: 'Learn to read tails, ears and whiskers', es: 'Aprende a leer colas, orejas y bigotes' },
    { en: 'Think again about the animals we share our homes with', es: 'Mira con otros ojos a los animales con los que vivimos' },
    { en: 'Join the pack at the green-screen photo booth', es: 'Únete a la manada en la cabina de fotos con pantalla verde' },
  ],
  duration_minutes: 60,
  ages: { en: 'All ages', es: 'Para todas las edades' },
  good_to_know: [
    { en: 'Children under 4 come in free and do not need a ticket.', es: 'Los niños menores de 4 años entran gratis y no necesitan entrada.' },
    {
      en: 'Please arrive during your 30-minute entry time. After that, stay as long as you like until closing.',
      es: 'Llega dentro de tu horario de entrada de 30 minutos. Después, quédate todo lo que quieras hasta el cierre.',
    },
    {
      en: 'Pets stay at home, please. Trained service animals are always welcome.',
      es: 'Las mascotas se quedan en casa, por favor. Los animales de servicio entrenados siempre son bienvenidos.',
    },
    {
      en: 'The route is step-free and strollers are welcome. There is a bag check by the entrance, and you can take photos throughout.',
      es: 'El recorrido no tiene escalones y los cochecitos son bienvenidos. Hay guardarropa junto a la entrada y puedes tomar fotos en todo el recorrido.',
    },
  ],
  faq: [
    {
      q: { en: 'Can I bring my dog or cat?', es: '¿Puedo llevar a mi perro o a mi gato?' },
      a: {
        en: 'We love them, but no. For the comfort and safety of every visitor, only trained service animals can come into the hall.',
        es: 'Los queremos mucho, pero no. Por la comodidad y la seguridad de todos los visitantes, solo pueden entrar animales de servicio entrenados.',
      },
    },
    {
      q: { en: 'What does my entry time mean?', es: '¿Qué significa mi horario de entrada?' },
      a: {
        en: 'It is the half-hour window when you come in. There is no time limit once you are inside.',
        es: 'Es la franja de media hora en la que entras. Una vez adentro, no hay límite de tiempo.',
      },
    },
    {
      q: { en: 'Can I change my booking?', es: '¿Puedo cambiar mi reserva?' },
      a: {
        en: 'Yes. You can move it yourself up to 2 hours before your entry time, using the link in your confirmation email. For refunds, please ask the box office team.',
        es: 'Sí. Puedes moverla por tu cuenta hasta 2 horas antes de tu horario de entrada, desde el enlace de tu correo de confirmación. Para reembolsos, consulta al equipo de taquilla.',
      },
    },
  ],
  art: { hero: 'living-room.jpg', card: 'dog-park.jpg', tall: 'living-room.jpg', voucher: 'living-room.jpg' },
  tint: '#2d251c',
  venue: {
    name: 'Seagrape Exhibition Hall',
    city: 'Miami',
    region: 'Florida',
    country: 'US',
    address: 'Edgewater, Miami',
    timezone: 'America/New_York',
    currency: 'USD',
    locale: 'en',
    tax: { mode: 'added', rate_bps: 700, label: { en: 'sales tax', es: 'impuesto sobre las ventas' } },
  },
  run: {
    starts_in_days: -22,
    length_days: 165,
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
    fee: { per_ticket: 200, display: 'added' },
    reschedule_cutoff_hours: 2,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 64', es: 'De 13 a 64 años' },
      access: 'timed',
      price: 2200,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'timed',
      price: 1500,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 65 and over', es: 'Desde los 65 años' },
      access: 'timed',
      price: 1900,
      admits: 1,
    },
    {
      code: 'student',
      name: { en: 'Student', es: 'Estudiante' },
      description: { en: 'With a valid student card', es: 'Con credencial de estudiante vigente' },
      access: 'timed',
      price: 1800,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: { en: 'Four people, with one or two adults', es: 'Cuatro personas, con uno o dos adultos' },
      access: 'timed',
      price: 7000,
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
      price: 3500,
      admits: 1,
      includes: ['photo-dog-park'],
    },
  ],
  addons: [
    {
      code: 'photo-dog-park',
      kind: 'photo_package',
      name: { en: 'Dog park portrait', es: 'Retrato en el parque para perros' },
      description: {
        en: 'One green-screen photo at the dog park, with the pack in full play behind you. One print to take home and a digital copy by email.',
        es: 'Una foto con pantalla verde en el parque para perros, con la manada jugando detrás de ti. Una impresión para llevar y una copia digital por correo.',
      },
      price: 1200,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photo-best-friends',
      kind: 'photo_package',
      name: { en: 'Best friends photo set', es: 'Set de fotos de mejores amigos' },
      description: {
        en: "Three prints for the whole pack: at the dog park, on the sofa in the cats' living room, or both. Every photo is also sent to your email.",
        es: 'Tres impresiones para toda la manada: en el parque para perros, en el sofá de la sala de los gatos o en los dos. Todas las fotos llegan también a tu correo.',
      },
      price: 2600,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio-paws-whiskers',
      kind: 'audio_guide',
      name: { en: 'Paws and whiskers audio guide', es: 'Audioguía de patas y bigotes' },
      description: {
        en: 'Purrs, barks and a short story for each stop, with a family track for younger ears. Plays on your own phone, in English or Spanish.',
        es: 'Ronroneos, ladridos y un relato breve para cada parada, con una versión familiar para los más pequeños. Se escucha en tu propio teléfono, en inglés o en español.',
      },
      price: 600,
    },
    {
      code: 'pet-bandana',
      kind: 'souvenir',
      name: { en: 'Pet bandana', es: 'Pañoleta para tu mascota' },
      description: {
        en: 'A soft cotton bandana for the friend who stayed home. Two sizes: cat and small dog, or medium and large dog.',
        es: 'Una pañoleta suave de algodón para el amigo que se quedó en casa. Dos tallas: gato y perro pequeño, o perro mediano y grande.',
      },
      price: 900,
    },
  ],
  promos: [
    { code: 'WHISKERS15', label: { en: 'Whiskers offer', es: 'Oferta bigotes' }, kind: 'percent', value: 15 },
    { code: 'FETCH400', label: { en: 'Fetch saver', es: 'Descuento trae la pelota' }, kind: 'amount', value: 400 },
  ],
  programmes: [
    {
      code: 'animal-senses-lab',
      kind: 'school',
      name: { en: 'Sniff, listen, compare: an animal senses lab', es: 'Olfatear, escuchar, comparar: laboratorio de los sentidos' },
      description: {
        en: 'Your class tests its own senses against those of cats and dogs. Students measure, record and graph the results, then talk about caring for animals. Links to life science, math and health.',
        es: 'La clase compara sus propios sentidos con los de gatos y perros. Los estudiantes miden, registran y grafican los resultados, y luego conversan sobre el cuidado de los animales. Se relaciona con ciencias naturales, matemáticas y salud.',
      },
      price_per_head: 1200,
      min_size: 15,
    },
    {
      code: 'pack-outing',
      kind: 'group',
      name: { en: 'Pack outing', es: 'Salida en manada' },
      description: {
        en: 'For clubs, co-workers and birthday parties of pet people. Take the challenges as a pack, settle the cat person or dog person question and compare scores at the end.',
        es: 'Para clubes, compañeros de trabajo y cumpleaños de amantes de las mascotas. Enfrenten los retos en manada, resuelvan de una vez si son de gatos o de perros y comparen puntajes al final.',
      },
      price_per_head: 1800,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'For the cat people and the dog people', es: 'Para los de gatos y para los de perros' },
    blurb: {
      en: 'A treat for someone who talks to their pet and is sure it answers. They choose the day; you get the credit.',
      es: 'Un premio para alguien que le habla a su mascota y está seguro de que le contesta. Esa persona elige el día; el detalle es tuyo.',
    },
    amounts: [2500, 5000, 7500, 10000],
  },
}

export default exhibition
