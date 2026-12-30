import type { SeedExhibition } from './types'

// Example data. The exhibition is real; the venue, dates, prices, add-ons and programmes here are invented.
const exhibition: SeedExhibition = {
  slug: 'rescue',
  name: 'Rescue',
  short: 'Rescue',
  tagline: {
    en: 'Train like the crews who answer the call',
    es: 'Entrena como los equipos que salen a cada emergencia',
  },
  description: {
    en: 'Somewhere, right now, a crew is heading out to help. Rescue puts you in their boots. Find out what it takes to reach someone in trouble on land, at sea or from the air, and try the kind of tasks crews train for until staying calm becomes a habit.\n\nIt is a hands-on visit for families, school groups and anyone who has ever wondered what happens after the alarm sounds. Think fast, keep your nerve, work as a team, and leave with new respect for the people who do this every day.',
    es: 'Ahora mismo, en algún lugar, un equipo sale a ayudar. Rescue te pone en sus botas. Descubre qué hace falta para llegar hasta alguien en apuros por tierra, mar o aire, y prueba el tipo de tareas que los rescatistas practican hasta que mantener la calma se vuelve costumbre.\n\nEs una visita para tocar y probar, pensada para familias, cursos y cualquiera que se haya preguntado qué pasa después de que suena la alarma. Piensa rápido, mantén el pulso firme, trabaja en equipo y llévate un respeto nuevo por quienes hacen esto todos los días.',
  },
  highlights: [
    { en: 'Try the kind of drills that rescue crews train for', es: 'Prueba el tipo de ejercicios que practican los rescatistas' },
    { en: 'Find out how crews keep calm and work as one', es: 'Descubre cómo los equipos mantienen la calma y trabajan unidos' },
    { en: 'See how a rescue comes together on land, at sea and in the air', es: 'Mira cómo se arma un rescate por tierra, mar y aire' },
    { en: 'Pose beside a rescue helicopter at the photo booth', es: 'Posa junto a un helicóptero de rescate en la cabina de fotos' },
  ],
  duration_minutes: 75,
  ages: { en: 'Best for ages 5 and up', es: 'Ideal desde los 5 años' },
  good_to_know: [
    { en: 'Children under 4 come in free and do not need a ticket.', es: 'Los niños menores de 4 años entran gratis y no necesitan entrada.' },
    {
      en: 'Your ticket is for one day. Arrive at any time during opening hours, up to one hour before closing.',
      es: 'Tu entrada vale para un día. Llega cuando quieras dentro del horario, hasta una hora antes del cierre.',
    },
    {
      en: 'Wear comfortable, closed shoes and clothes you can move in. You will be on your feet for most of the visit.',
      es: 'Ven con zapatillas o zapatos cerrados y ropa cómoda. Vas a estar de pie y en movimiento casi toda la visita.',
    },
    {
      en: 'The hall is step-free. Strollers and wheelchairs are welcome, and there are lockers for bags by the entrance.',
      es: 'El recinto no tiene escalones. Los coches de bebé y las sillas de ruedas son bienvenidos, y hay casilleros para bolsos en la entrada.',
    },
  ],
  faq: [
    {
      q: { en: 'Do I need to book an entry time?', es: '¿Tengo que reservar una hora de ingreso?' },
      a: {
        en: 'No. Rescue tickets are for a day, not for an entry time. Choose your date and arrive whenever suits you during opening hours.',
        es: 'No. Las entradas de Rescue son para un día, no para una hora de ingreso. Elige tu fecha y llega cuando te acomode dentro del horario.',
      },
    },
    {
      q: { en: 'Can I change my date?', es: '¿Puedo cambiar la fecha?' },
      a: {
        en: 'Yes. You can move your booking yourself up to 24 hours before your visit, using the link in your confirmation email. For refunds, please ask our box office team.',
        es: 'Sí. Puedes cambiar tu reserva por tu cuenta hasta 24 horas antes de la visita, desde el enlace del correo de confirmación. Para devoluciones, consulta con el equipo de taquilla.',
      },
    },
    {
      q: { en: 'Is it suitable for young children?', es: '¿Es adecuada para niños pequeños?' },
      a: {
        en: 'Yes. Children of any age are welcome with an adult, and children under 4 come in free. We suggest the visit for ages 5 and up.',
        es: 'Sí. Los niños de cualquier edad son bienvenidos con un adulto, y los menores de 4 años entran gratis. Recomendamos la visita desde los 5 años.',
      },
    },
  ],
  art: { hero: 'fire-station.jpg', card: 'rescue-helicopter.jpg', tall: 'fire-station.jpg', voucher: 'fire-station.jpg' },
  tint: '#252320',
  venue: {
    name: 'Pabellón Precordillera',
    city: 'Santiago',
    country: 'CL',
    address: 'La Reina, Santiago',
    timezone: 'America/Santiago',
    currency: 'CLP',
    locale: 'es',
    tax: { mode: 'included', rate_bps: 1900, label: { en: 'VAT', es: 'IVA' } },
  },
  run: {
    starts_in_days: -18,
    length_days: 150,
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
    day_capacity: 700,
    fee: { per_ticket: 0, display: 'included' },
    reschedule_cutoff_hours: 24,
  },
  tickets: [
    {
      code: 'adult',
      name: { en: 'Adult', es: 'Adulto' },
      description: { en: 'Ages 13 to 59', es: 'De 13 a 59 años' },
      access: 'day',
      price: 9900,
      admits: 1,
    },
    {
      code: 'child',
      name: { en: 'Child', es: 'Niño' },
      description: { en: 'Ages 4 to 12', es: 'De 4 a 12 años' },
      access: 'day',
      price: 6900,
      admits: 1,
    },
    {
      code: 'senior',
      name: { en: 'Senior', es: 'Adulto mayor' },
      description: { en: 'Ages 60 and over', es: 'Desde los 60 años' },
      access: 'day',
      price: 7900,
      admits: 1,
    },
    {
      code: 'family',
      name: { en: 'Family', es: 'Familia' },
      description: { en: 'Four people, with one or two adults', es: 'Cuatro personas, con uno o dos adultos' },
      access: 'day',
      price: 31900,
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
      price: 16200,
      admits: 1,
      includes: ['photo-helicopter'],
    },
  ],
  addons: [
    {
      code: 'photo-helicopter',
      kind: 'photo_package',
      name: { en: 'Rescue helicopter portrait', es: 'Retrato con el helicóptero de rescate' },
      description: {
        en: 'One green-screen photo on the helipad, right beside the rescue helicopter. One print to take home and a digital copy by email.',
        es: 'Una foto con pantalla verde en el helipuerto, al lado del helicóptero de rescate. Una copia impresa para llevar y otra digital por correo.',
      },
      price: 5900,
      photo: { prints: 1, digital: true },
    },
    {
      code: 'photo-crew-pack',
      kind: 'photo_package',
      name: { en: 'Crew photo pack', es: 'Pack de fotos de la brigada' },
      description: {
        en: 'Three prints for the whole crew, in the fire station, on the helipad or both. Every photo is also sent to your email.',
        es: 'Tres copias impresas para toda la brigada, en el cuartel de bomberos, en el helipuerto o en los dos. Todas las fotos llegan también a tu correo.',
      },
      price: 12900,
      photo: { prints: 3, digital: true },
    },
    {
      code: 'audio-radio-call',
      kind: 'audio_guide',
      name: { en: 'Radio call audio guide', es: 'Audioguía por radio' },
      description: {
        en: 'Follow one rescue from the first call to the return to base, told as radio messages that play on your own phone. In Spanish and English.',
        es: 'Sigue un rescate desde el primer llamado hasta el regreso a la base, contado como mensajes de radio que escuchas en tu teléfono. En español e inglés.',
      },
      price: 3500,
    },
    {
      code: 'junior-helmet',
      kind: 'souvenir',
      name: { en: 'Junior rescuer helmet', es: 'Casco de rescatista junior' },
      description: {
        en: 'A lightweight play helmet with a clip-on light, ready for missions at home. One size, for ages 4 to 10.',
        es: 'Un casco de juguete liviano con linterna, listo para las misiones en casa. Talla única, de 4 a 10 años.',
      },
      price: 6900,
    },
  ],
  promos: [
    { code: 'SIREN10', label: { en: 'Siren call offer', es: 'Oferta toque de sirena' }, kind: 'percent', value: 10 },
    { code: 'LADDER1000', label: { en: 'Up the ladder saver', es: 'Descuento escalera arriba' }, kind: 'amount', value: 1000 },
  ],
  programmes: [
    {
      code: 'class-rescue-mission',
      kind: 'school',
      name: { en: 'Run a rescue: a mission for your class', es: 'Dirigir un rescate: una misión para el curso' },
      description: {
        en: 'Your class runs a rescue from the first call to the debrief. Students split into crews, share out the roles and solve each task together. Links to science, physical education and citizenship.',
        es: 'El curso dirige un rescate desde el primer llamado hasta la evaluación final. Los estudiantes se dividen en brigadas, se reparten los roles y resuelven cada tarea en conjunto. Se vincula con ciencias naturales, educación física y formación ciudadana.',
      },
      price_per_head: 5900,
      min_size: 15,
    },
    {
      code: 'crew-outing',
      kind: 'group',
      name: { en: 'Crew outing', es: 'Salida de brigada' },
      description: {
        en: 'A shared outing for clubs, companies and birthday parties. Take on the challenges as one crew, find out who keeps the coolest head under pressure and celebrate together at the end.',
        es: 'Una salida para clubes, empresas y cumpleaños. Enfrenten los desafíos como una sola brigada, descubran quién mantiene la cabeza fría bajo presión y celebren juntos al terminar.',
      },
      price_per_head: 7900,
      min_size: 10,
    },
  ],
  voucher: {
    title: { en: 'Give a rescue mission', es: 'Regala una misión de rescate' },
    blurb: {
      en: 'A day of sirens, teamwork and steady nerves, for someone who has always wanted to ride along. They choose the date.',
      es: 'Un día de sirenas, trabajo en equipo y nervios de acero, para alguien que siempre quiso subirse al carro bomba. La fecha la elige quien lo recibe.',
    },
    amounts: [10000, 20000, 30000, 50000],
  },
}

export default exhibition
