import { categoryKey } from "./category-name";

describe("categoryKey", () => {
  it.each([
    ["Вечірка", "Вечірки"],
    ["Майстер клас", "Майстер-класи"],
    ["  нетворкінг ", "Нетворкінг"],
    ["Мистецтво", "МИСТЕЦТВО"],
    ["Лекція", "Лекції"],
    ["Настільні  ігри", "настільні ігри"],
    ["Workshop", "Workshops"],
    ["Комп’ютерні ігри", "Комп'ютерні ігри"],
  ])("treats %s and %s as one category", (a, b) => {
    expect(categoryKey(a)).toBe(categoryKey(b));
  });

  it.each([
    ["Вечірка", "Вечірка для дітей"],
    ["Теніс", "Настільний теніс"],
    ["Духовні практики", "Медитативні практики"],
    ["Спорт", "СПА"],
    ["Fitness", "Fitnes club"],
  ])("keeps %s and %s apart", (a, b) => {
    expect(categoryKey(a)).not.toBe(categoryKey(b));
  });
});
