import { Details, Topic } from "./language";

/** Small functions the Code Builder can write, in JavaScript and Python. All of this code was written for Handoff. */

export type Language = "js" | "py";
export interface FunctionTopic extends Topic {
  /** What it does, to finish the sentence "a function that…". */
  does: string;
  js(d: Details): string;
  py(d: Details): string;
  /** An example call, which works in both languages. */
  example?: string | ((d: Details, language: Language) => string);
}

const range = (d: Details, low: number, high: number): [number, number] => (d.numbers.length > 1 ? [d.numbers[0], d.numbers[1]] : d.numbers.length ? [low, d.numbers[0]] : [low, high]);
const backwards = (d: Details) => /descend|highest|largest|biggest|newest|z to a|high to low/i.test(d.text);
const sortKey = (d: Details) => /\bby\s+(?:the\s+|their\s+)?([a-z_]\w*)/i.exec(d.text)?.[1];

export const FUNCTION_TOPICS: FunctionTopic[] = [
  { id: "hello", does: "says hello", phrases: ["hello world", "print hello", "say hello", "greet", "greeting"], js: () => `function greet(name) {\n  return "Hello, " + name + "!";\n}`, py: () => `def greet(name):\n    return "Hello, " + name + "!"`, example: 'greet("world")' },
  { id: "sum", does: "adds up a list of numbers", phrases: ["sum", "add up", "add number", "total"], js: () => `function sum(numbers) {\n  let total = 0;\n  for (const number of numbers) {\n    total = total + number;\n  }\n  return total;\n}`, py: () => `def add_up(numbers):\n    total = 0\n    for number in numbers:\n        total = total + number\n    return total`, example: (_, l) => (l === "js" ? "sum([1, 2, 3])" : "add_up([1, 2, 3])") },
  { id: "average", does: "finds the average of a list of numbers", phrases: ["average", "mean number"], covers: ["sum"], js: () => `function average(numbers) {\n  if (numbers.length === 0) return 0;\n  let total = 0;\n  for (const number of numbers) {\n    total = total + number;\n  }\n  return total / numbers.length;\n}`, py: () => `def average(numbers):\n    if not numbers:\n        return 0\n    return sum(numbers) / len(numbers)`, example: "average([4, 8, 12])" },
  { id: "largest", does: "finds the largest number in a list", phrases: ["largest number", "biggest number", "highest number", "maximum", "max"], js: () => `function largest(numbers) {\n  let best = numbers[0];\n  for (const number of numbers) {\n    if (number > best) best = number;\n  }\n  return best;\n}`, py: () => `def largest(numbers):\n    best = numbers[0]\n    for number in numbers:\n        if number > best:\n            best = number\n    return best`, example: "largest([3, 9, 4])" },
  { id: "smallest", does: "finds the smallest number in a list", phrases: ["smallest number", "lowest number", "minimum", "min"], js: () => `function smallest(numbers) {\n  let best = numbers[0];\n  for (const number of numbers) {\n    if (number < best) best = number;\n  }\n  return best;\n}`, py: () => `def smallest(numbers):\n    best = numbers[0]\n    for number in numbers:\n        if number < best:\n            best = number\n    return best`, example: "smallest([3, 9, 4])" },
  {
    id: "sort",
    does: "sorts a list without changing the original",
    phrases: ["sort", "sort list", "sort array", "sort number", "order list", "alphabetical"],
    covers: ["largest"],
    js: (d) => {
      const [key, back] = [sortKey(d), backwards(d)];
      const value = (name: string) => (key ? `${name}.${key}` : name);
      return `function sortList(list) {\n  return [...list].sort(function (a, b) {\n    if (${value("a")} < ${value("b")}) return ${back ? 1 : -1};\n    if (${value("a")} > ${value("b")}) return ${back ? -1 : 1};\n    return 0;\n  });\n}`;
    },
    py: (d) => {
      const [key, back] = [sortKey(d), backwards(d)];
      return `def sort_list(items):\n    return sorted(items${key ? `, key=lambda item: item["${key}"]` : ""}${back ? ", reverse=True" : ""})`;
    },
    example: (d, l) => {
      const key = sortKey(d);
      const list = key ? (l === "js" ? `[{ ${key}: 2 }, { ${key}: 1 }]` : `[{"${key}": 2}, {"${key}": 1}]`) : "[3, 1, 2]";
      return `${l === "js" ? "sortList" : "sort_list"}(${list})`;
    },
  },
  { id: "even", does: "keeps only the even numbers", phrases: ["even number", "filter even", "even"], js: () => `function onlyEven(numbers) {\n  return numbers.filter(function (number) {\n    return number % 2 === 0;\n  });\n}`, py: () => `def only_even(numbers):\n    return [number for number in numbers if number % 2 == 0]`, example: (_, l) => `${l === "js" ? "onlyEven" : "only_even"}([1, 2, 3, 4])` },
  { id: "odd", does: "keeps only the odd numbers", phrases: ["odd number", "filter odd", "odd"], js: () => `function onlyOdd(numbers) {\n  return numbers.filter(function (number) {\n    return number % 2 !== 0;\n  });\n}`, py: () => `def only_odd(numbers):\n    return [number for number in numbers if number % 2 != 0]`, example: (_, l) => `${l === "js" ? "onlyOdd" : "only_odd"}([1, 2, 3, 4])` },
  { id: "reverse", does: "reverses some text", phrases: ["reverse", "reverse string", "reverse text", "backwards text"], js: () => `function reverse(text) {\n  return [...text].reverse().join("");\n}`, py: () => `def reverse(text):\n    return text[::-1]`, example: 'reverse("hello")' },
  { id: "palindrome", does: "checks whether text reads the same backwards", phrases: ["palindrome"], covers: ["reverse"], js: () => `function isPalindrome(text) {\n  const letters = text.toLowerCase().replace(/[^a-z0-9]/g, "");\n  return letters === [...letters].reverse().join("");\n}`, py: () => `def is_palindrome(text):\n    letters = [c for c in text.lower() if c.isalnum()]\n    return letters == letters[::-1]`, example: (_, l) => `${l === "js" ? "isPalindrome" : "is_palindrome"}("Never odd or even")` },
  { id: "factorial", does: "multiplies all the whole numbers up to n", phrases: ["factorial"], js: () => `function factorial(n) {\n  let result = 1;\n  for (let i = 2; i <= n; i++) {\n    result = result * i;\n  }\n  return result;\n}`, py: () => `def factorial(n):\n    result = 1\n    for i in range(2, n + 1):\n        result = result * i\n    return result`, example: "factorial(5)" },
  { id: "fibonacci", does: "lists the first Fibonacci numbers", phrases: ["fibonacci"], js: () => `function fibonacci(count) {\n  const numbers = [];\n  let a = 0;\n  let b = 1;\n  for (let i = 0; i < count; i++) {\n    numbers.push(a);\n    [a, b] = [b, a + b];\n  }\n  return numbers;\n}`, py: () => `def fibonacci(count):\n    numbers = []\n    a, b = 0, 1\n    for _ in range(count):\n        numbers.append(a)\n        a, b = b, a + b\n    return numbers`, example: (d) => `fibonacci(${Math.min(50, Math.max(1, d.numbers[0] ?? 10))})` },
  { id: "prime", does: "checks whether a number is prime", phrases: ["prime", "prime number"], js: () => `function isPrime(n) {\n  if (n < 2) return false;\n  for (let i = 2; i * i <= n; i++) {\n    if (n % i === 0) return false;\n  }\n  return true;\n}`, py: () => `def is_prime(n):\n    if n < 2:\n        return False\n    i = 2\n    while i * i <= n:\n        if n % i == 0:\n            return False\n        i = i + 1\n    return True`, example: (d, l) => `${l === "js" ? "isPrime" : "is_prime"}(${d.numbers[0] ?? 7})` },
  { id: "fizzbuzz", does: "plays FizzBuzz", phrases: ["fizzbuzz", "fizz buzz"], covers: ["loop"], js: () => `function fizzBuzz(last) {\n  const lines = [];\n  for (let i = 1; i <= last; i++) {\n    if (i % 15 === 0) lines.push("FizzBuzz");\n    else if (i % 3 === 0) lines.push("Fizz");\n    else if (i % 5 === 0) lines.push("Buzz");\n    else lines.push(String(i));\n  }\n  return lines.join("\\n");\n}`, py: () => `def fizz_buzz(last):\n    lines = []\n    for i in range(1, last + 1):\n        if i % 15 == 0:\n            lines.append("FizzBuzz")\n        elif i % 3 == 0:\n            lines.append("Fizz")\n        elif i % 5 == 0:\n            lines.append("Buzz")\n        else:\n            lines.append(str(i))\n    return "\\n".join(lines)`, example: (d, l) => `${l === "js" ? "fizzBuzz" : "fizz_buzz"}(${Math.max(...d.numbers, 0) || 15})` },
  { id: "vowels", does: "counts the vowels in some text", phrases: ["count vowel", "vowel"], js: () => `function countVowels(text) {\n  let count = 0;\n  for (const letter of text.toLowerCase()) {\n    if ("aeiou".includes(letter)) count = count + 1;\n  }\n  return count;\n}`, py: () => `def count_vowels(text):\n    count = 0\n    for letter in text.lower():\n        if letter in "aeiou":\n            count = count + 1\n    return count`, example: (_, l) => `${l === "js" ? "countVowels" : "count_vowels"}("Hello there")` },
  { id: "words", does: "counts the words in some text", phrases: ["count word", "word count"], js: () => `function countWords(text) {\n  return text.split(/\\s+/).filter(Boolean).length;\n}`, py: () => `def count_words(text):\n    return len(text.split())`, example: (_, l) => `${l === "js" ? "countWords" : "count_words"}("one two three")` },
  { id: "capitalize", does: "gives every word a capital letter", phrases: ["capitalize", "capital letter", "title case", "uppercase first letter"], js: () => `function capitalize(text) {\n  return text\n    .split(" ")\n    .map(function (word) {\n      return word.charAt(0).toUpperCase() + word.slice(1);\n    })\n    .join(" ");\n}`, py: () => `def capitalize(text):\n    return " ".join(word[:1].upper() + word[1:] for word in text.split(" "))`, example: 'capitalize("hello big world")' },
  { id: "unique", does: "removes repeated items from a list", phrases: ["remove duplicate", "duplicate", "unique"], js: () => `function unique(list) {\n  return [...new Set(list)];\n}`, py: () => `def unique(items):\n    return list(dict.fromkeys(items))`, example: "unique([1, 2, 2, 3])" },
  { id: "random", does: "picks a random whole number", phrases: ["random number", "random"], js: () => `function randomNumber(low, high) {\n  return Math.floor(Math.random() * (high - low + 1)) + low;\n}`, py: () => `import random\n\n\ndef random_number(low, high):\n    return random.randint(low, high)`, example: (d, l) => `${l === "js" ? "randomNumber" : "random_number"}(${range(d, 1, 10).join(", ")})` },
  { id: "celsius", does: "turns Fahrenheit into Celsius", phrases: ["fahrenheit to celsius", "to celsius"], js: () => `function toCelsius(fahrenheit) {\n  return ((fahrenheit - 32) * 5) / 9;\n}`, py: () => `def to_celsius(fahrenheit):\n    return (fahrenheit - 32) * 5 / 9`, example: (d, l) => `${l === "js" ? "toCelsius" : "to_celsius"}(${d.numbers[0] ?? 212})` },
  { id: "fahrenheit", does: "turns Celsius into Fahrenheit", phrases: ["celsius to fahrenheit", "to fahrenheit"], js: () => `function toFahrenheit(celsius) {\n  return (celsius * 9) / 5 + 32;\n}`, py: () => `def to_fahrenheit(celsius):\n    return celsius * 9 / 5 + 32`, example: (d, l) => `${l === "js" ? "toFahrenheit" : "to_fahrenheit"}(${d.numbers[0] ?? 100})` },
  { id: "leap", does: "checks whether a year is a leap year", phrases: ["leap year"], js: () => `function isLeapYear(year) {\n  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;\n}`, py: () => `def is_leap_year(year):\n    return (year % 4 == 0 and year % 100 != 0) or year % 400 == 0`, example: (d, l) => `${l === "js" ? "isLeapYear" : "is_leap_year"}(${d.numbers[0] ?? 2028})` },
  { id: "email", does: "checks whether text looks like an email address", phrases: ["validate email", "check email", "valid email", "email valid"], js: () => `function looksLikeEmail(text) {\n  return /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(text);\n}`, py: () => `import re\n\n\ndef looks_like_email(text):\n    return re.fullmatch(r"[^\\s@]+@[^\\s@]+\\.[^\\s@]+", text) is not None`, example: (_, l) => `${l === "js" ? "looksLikeEmail" : "looks_like_email"}("sam@example.com")` },
  { id: "multiplication", does: "writes out a times table", phrases: ["multiplication table", "times table"], covers: ["loop"], js: () => `function timesTable(number) {\n  const lines = [];\n  for (let i = 1; i <= 10; i++) {\n    lines.push(number + " x " + i + " = " + number * i);\n  }\n  return lines.join("\\n");\n}`, py: () => `def times_table(number):\n    lines = []\n    for i in range(1, 11):\n        lines.append(f"{number} x {i} = {number * i}")\n    return "\\n".join(lines)`, example: (d, l) => `${l === "js" ? "timesTable" : "times_table"}(${d.numbers[0] ?? 7})` },
  { id: "shuffle", does: "puts a list in a random order", phrases: ["shuffle", "random order"], covers: ["random"], js: () => `function shuffle(list) {\n  const mixed = [...list];\n  for (let i = mixed.length - 1; i > 0; i--) {\n    const j = Math.floor(Math.random() * (i + 1));\n    [mixed[i], mixed[j]] = [mixed[j], mixed[i]];\n  }\n  return mixed;\n}`, py: () => `import random\n\n\ndef shuffle(items):\n    return random.sample(items, len(items))`, example: "shuffle([1, 2, 3, 4, 5])" },
  {
    id: "loop",
    does: "counts from one number to another",
    phrases: ["loop", "for loop", "print number", "count to", "count from"],
    js: (d) => {
      const [from, to] = range(d, 1, 10);
      return from <= to ? `for (let i = ${from}; i <= ${to}; i++) {\n  console.log(i);\n}` : `for (let i = ${from}; i >= ${to}; i--) {\n  console.log(i);\n}`;
    },
    py: (d) => {
      const [from, to] = range(d, 1, 10).map(Math.round);
      return from <= to ? `for i in range(${from}, ${to + 1}):\n    print(i)` : `for i in range(${from}, ${to - 1}, -1):\n    print(i)`;
    },
  },
  { id: "fetch", does: "gets JSON data from a web address", phrases: ["fetch", "fetch data", "get json", "call api", "load data"], js: () => `async function getData(address) {\n  const response = await fetch(address);\n  if (!response.ok) {\n    throw new Error("The server answered " + response.status);\n  }\n  return response.json();\n}`, py: () => `import json\nfrom urllib.request import urlopen\n\n\ndef get_data(address):\n    with urlopen(address) as response:\n        return json.load(response)` },
];

/** The function, with a line that tries it out unless it goes into the middle of someone's code. */
export function writeFunction(topic: FunctionTopic, details: Details, language: Language, withExample: boolean): string {
  const code = topic[language](details);
  const example = typeof topic.example === "function" ? topic.example(details, language) : topic.example;
  return withExample && example ? `${code}\n\n${language === "js" ? `console.log(${example});` : `print(${example})`}` : code;
}

/** The name a piece of code defines, to notice when a file already has it. */
export const definedName = (code: string) => /^(?:async )?(?:function|def) (\w+)/m.exec(code)?.[1];
