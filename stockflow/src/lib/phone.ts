interface PhoneEntry {
  /** Так, як записала людина, разом з іменем чи внутрішнім номером. */
  text: string;
  /** Що набирати. null: у записі немає повного номера. */
  dial: string | null;
}

/** Між номерами ставлять кому, крапку з комою або риску. Риска всередині «123-45-67/68» нового номера не починає. */
const SEPARATOR = /[,;\n]+|\s*\/\s*(?=\+?\d[\d\s().-]{6,})/;

/** «+380 67 123 45 67, 044 123 45 67 дод. 12» це два номери: набрані разом, вони нікуди не додзвоняться. */
export const phoneEntries = (value: string): PhoneEntry[] =>
  value
    .split(SEPARATOR)
    .map((part) => part.trim())
    .filter((part, index, all) => part && all.indexOf(part) === index)
    .map((text) => {
      const number = text.match(/\+?\d[\d\s().-]*\d/)?.[0].replace(/[^\d+]/g, "") ?? "";
      const digits = number.replace("+", "").length;
      return { text, dial: digits >= 5 && digits <= 15 ? number : null };
    });
