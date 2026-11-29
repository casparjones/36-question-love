// Die 36 Fragen nach Arthur Aron (1997), in drei Runden zu je zwölf Fragen.

export const ROUNDS = [
  {
    title: 'Lockeres Kennenlernen',
    questions: [
      'Wenn du dir auf der ganzen Welt jemanden aussuchen könntest: Wen würdest du gerne als Gast zum Abendessen einladen?',
      'Wärst du gerne berühmt? Und wenn ja, auf welche Weise?',
      'Übst du manchmal vor einem Telefonat, was du sagen wirst? Warum?',
      'Wie sieht ein „perfekter“ Tag für dich aus?',
      'Wann hast du das letzte Mal für dich selbst gesungen? Und wann für jemand anderen?',
      'Wenn du 90 Jahre alt werden könntest und für die letzten 60 Jahre deines Lebens entweder den Geist oder den Körper eines 30-Jährigen behalten dürftest: Was würdest du wählen?',
      'Hast du eine geheime Vorahnung davon, wie du einmal sterben wirst?',
      'Nenne drei Dinge, die dein Gegenüber und du gemeinsam zu haben scheinen.',
      'Wofür in deinem Leben bist du am dankbarsten?',
      'Wenn du irgendetwas an der Art, wie du erzogen wurdest, ändern könntest: Was wäre das?',
      'Nimm dir vier Minuten Zeit und erzähle deinem Gegenüber deine Lebensgeschichte so detailliert wie möglich.',
      'Wenn du morgen aufwachen könntest und eine neue Eigenschaft oder Fähigkeit hättest: Welche wäre das?',
    ],
  },
  {
    title: 'Tiefergehende Fragen',
    questions: [
      'Wenn dir eine Kristallkugel die Wahrheit über dich selbst, dein Leben, die Zukunft oder irgendetwas anderes sagen könnte: Was würdest du wissen wollen?',
      'Gibt es etwas, wovon du schon lange träumst, es zu tun? Warum hast du es noch nicht getan?',
      'Was ist die größte Errungenschaft deines Lebens?',
      'Was schätzt du in einer Freundschaft am meisten?',
      'Was ist deine wertvollste Erinnerung?',
      'Was ist deine schlimmste Erinnerung?',
      'Wenn du wüsstest, dass du in einem Jahr plötzlich sterben wirst: Würdest du irgendetwas an der Art ändern, wie du jetzt lebst? Warum?',
      'Was bedeutet Freundschaft für dich?',
      'Welche Rolle spielen Liebe und Zuneigung in deinem Leben?',
      'Nennt abwechselnd etwas, das ihr an dem anderen als positive Eigenschaft wahrnehmt. Insgesamt fünf Punkte pro Person.',
      'Wie eng und herzlich ist deine Familie? Glaubst du, deine Kindheit war glücklicher als die der meisten anderen Menschen?',
      'Wie stehst du zu deiner Beziehung zu deiner Mutter?',
    ],
  },
  {
    title: 'Verletzlichkeit und Nähe',
    questions: [
      'Formuliere drei wahre Aussagen, die mit „Wir“ beginnen. Zum Beispiel: „Wir sind beide in diesem Raum und fühlen …“',
      'Vervollständige diesen Satz: „Ich wünschte, ich hätte jemanden, mit dem ich … teilen kann.“',
      'Wenn du mit deinem Gegenüber eng befreundet werden würdest: Was wäre für ihn oder sie besonders wichtig über dich zu wissen?',
      'Sag deinem Gegenüber, was du an ihm oder ihr magst – sei dabei diesmal ganz ehrlich und sage Dinge, die du jemandem, den du gerade erst kennengelernt hast, normalerweise nicht sagen würdest.',
      'Teile einen peinlichen Moment aus deinem Leben mit deinem Gegenüber.',
      'Wann hast du das letzte Mal vor einer anderen Person geweint? Und wann allein?',
      'Sag deinem Gegenüber etwas, das du jetzt schon an ihm oder ihr magst.',
      'Was, wenn überhaupt etwas, ist zu ernst, um darüber Witze zu machen?',
      'Wenn du heute Abend sterben würdest, ohne die Möglichkeit, noch mit jemandem zu sprechen: Was würdest du am meisten bereuen, nicht gesagt zu haben? Warum hast du es dieser Person noch nicht gesagt?',
      'Dein Haus mit allem, was du besitzt, fängt Feuer. Nachdem du deine Liebsten und Haustiere gerettet hast, bleibt dir noch Zeit für einen letzten Gang, um einen einzigen Gegenstand sicher zu retten. Welcher wäre das? Warum?',
      'Von allen Menschen in deiner Familie: Wessen Tod würde dich am meisten erschüttern? Warum?',
      'Teile ein persönliches Problem mit deinem Gegenüber und frage ihn oder sie um Rat, wie er oder sie damit umgehen würde. Bitte die Person außerdem darum, dir widerzuspiegeln, wie du auf sie wirkst, während du über dieses Problem sprichst.',
    ],
  },
];

export const QUESTIONS = ROUNDS.flatMap((round, r) =>
  round.questions.map((text, i) => ({ text, round: r, roundTitle: round.title, inRound: i + 1 }))
);
