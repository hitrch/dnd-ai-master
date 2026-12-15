import type { CharacterTemplateCreateBody } from "@dnd/shared"

// Starter catalogue for the seed command. Level 1 numbers after SRD 5.1, folded into the ready-made
// values the engine uses (no ability scores, no spells): proficiency +2 is already in attack bonuses
// and proficient skills. Game content is in the game's language.
export const INITIAL_CHARACTER_TEMPLATES: CharacterTemplateCreateBody[] = [
  {
    title: "Воин",
    description:
      "Закалённый боец в кольчуге. Лучше всех держит удар и сильнее всех бьёт в ближнем бою; " +
      "в запасе арбалет для дальних целей.",
    data: {
      // Str 16, Dex 12, Con 14, Wis 12, Cha 10; chain mail.
      maxHp: 12,
      armorClass: 16,
      initiativeModifier: 1,
      money: 10,
      skills: {
        athletics: 5,
        intimidation: 2,
        perception: 1,
        stealth: 1,
        persuasion: 0,
        deception: 0,
      },
      inventory: [
        {
          name: "Длинный меч",
          kind: "weapon",
          attackBonus: 5,
          damage: { diceCount: 1, diceSides: 8, bonus: 3 },
        },
        {
          name: "Лёгкий арбалет",
          kind: "weapon",
          attackBonus: 3,
          damage: { diceCount: 1, diceSides: 8, bonus: 1 },
        },
        {
          name: "Зелье лечения",
          kind: "healing_potion",
          healing: { diceCount: 2, diceSides: 4, bonus: 2 },
        },
        {
          name: "Набор путешественника",
          kind: "other",
          description: "Рюкзак, спальник, трутница, факелы, паёк на несколько дней, бурдюк.",
        },
      ],
    },
  },
  {
    title: "Плут",
    description:
      "Ловкий и незаметный. Мастер скрытности и обмана, первым замечает опасность и первым " +
      "действует в бою; бьёт рапирой или из короткого лука.",
    data: {
      // Str 10, Dex 16, Con 14, Wis 12, Cha 12; leather armor. Expertise: stealth, deception.
      maxHp: 10,
      armorClass: 14,
      initiativeModifier: 3,
      money: 15,
      skills: {
        stealth: 7,
        deception: 5,
        perception: 3,
        persuasion: 1,
        intimidation: 1,
        athletics: 0,
      },
      inventory: [
        {
          name: "Рапира",
          kind: "weapon",
          attackBonus: 5,
          damage: { diceCount: 1, diceSides: 8, bonus: 3 },
        },
        {
          name: "Короткий лук",
          kind: "weapon",
          attackBonus: 5,
          damage: { diceCount: 1, diceSides: 6, bonus: 3 },
        },
        {
          name: "Зелье лечения",
          kind: "healing_potion",
          healing: { diceCount: 2, diceSides: 4, bonus: 2 },
        },
        {
          name: "Воровские инструменты",
          kind: "other",
          description:
            "Отмычки, напильник, зеркальце на длинной ручке. Нужны, чтобы вскрывать замки.",
        },
      ],
    },
  },
  {
    title: "Жрец",
    description:
      "Служитель божества в тяжёлой броне со щитом. Его трудно ранить, он умеет убеждать " +
      "и несёт больше всех целебных зелий для отряда.",
    data: {
      // Str 14, Dex 10, Con 14, Wis 16, Cha 12; chain mail and shield.
      maxHp: 10,
      armorClass: 18,
      initiativeModifier: 0,
      money: 15,
      skills: {
        persuasion: 3,
        perception: 3,
        athletics: 2,
        intimidation: 1,
        deception: 1,
        stealth: 0,
      },
      inventory: [
        {
          name: "Булава",
          kind: "weapon",
          attackBonus: 4,
          damage: { diceCount: 1, diceSides: 6, bonus: 2 },
        },
        {
          name: "Зелье лечения",
          kind: "healing_potion",
          healing: { diceCount: 2, diceSides: 4, bonus: 2 },
        },
        {
          name: "Зелье лечения",
          kind: "healing_potion",
          healing: { diceCount: 2, diceSides: 4, bonus: 2 },
        },
        {
          name: "Священный символ",
          kind: "other",
          description: "Серебряный знак божества на цепочке.",
        },
      ],
    },
  },
  {
    title: "Волшебник",
    description:
      "Учёный маг: хрупок и плохо защищён, зато бьёт издалека огненным снарядом сильнее, " +
      "чем лук или арбалет. В ближнем бою полагается на кинжал.",
    data: {
      // Str 8, Dex 14, Con 14, Int 16, Wis 12; no armor. Fire Bolt is modelled as a weapon:
      // the engine has no spells, only attacks.
      maxHp: 8,
      armorClass: 12,
      initiativeModifier: 2,
      money: 10,
      skills: {
        stealth: 2,
        perception: 1,
        persuasion: 0,
        intimidation: 0,
        deception: 0,
        athletics: -1,
      },
      inventory: [
        {
          name: "Огненный снаряд",
          kind: "weapon",
          attackBonus: 5,
          damage: { diceCount: 1, diceSides: 10, bonus: 0 },
        },
        {
          name: "Кинжал",
          kind: "weapon",
          attackBonus: 4,
          damage: { diceCount: 1, diceSides: 4, bonus: 2 },
        },
        {
          name: "Зелье лечения",
          kind: "healing_potion",
          healing: { diceCount: 2, diceSides: 4, bonus: 2 },
        },
        {
          name: "Книга заклинаний",
          kind: "other",
          description: "Потёртый том в кожаном переплёте с записями и формулами.",
        },
      ],
    },
  },
]
