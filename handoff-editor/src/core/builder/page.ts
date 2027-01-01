import { capital, Details, escapeHtml as esc, Topic } from "./language";

/** Parts of a web page that the Code Builder can put together. All of this code was written for Handoff. */

export interface Part {
  html: string;
  css?: string;
  js?: string;
}
export interface PageTopic extends Topic {
  name: string;
  /** How it works, in a sentence or two. */
  about: string;
  /** Text that shows the page already has one. */
  mark: string;
  place?: "top";
  make(details: Details): Part;
}

const items = (d: Details, fallback: string[]) => (d.items.length ? d.items : fallback).map((item) => esc(capital(item)));
const number = (d: Details, fallback: number, max: number) => Math.min(max, Math.max(1, Math.round(d.numbers[0] ?? fallback)));
const accent = (d: Details) => d.color ?? "#0b6e5b";
const onAccent = (d: Details) => (/^(?:white|yellow|ivory|beige|khaki|lavender|aqua|cyan|lime|gold|silver|pink|light\w+)$/.test(d.color ?? "") ? "black" : "white");

export const PAGE_TOPICS: PageTopic[] = [
  {
    id: "navbar",
    name: "a navigation bar",
    phrases: ["navbar", "nav", "navigation", "menu", "menu bar"],
    covers: ["link"],
    about: "A <nav> element groups the page's main links. Flexbox puts them in a row.",
    mark: 'class="navbar"',
    place: "top",
    make: (d) => ({
      html: `<nav class="navbar">\n${items(d, ["Home", "About", "Contact"]).map((name) => `  <a href="#">${name}</a>`).join("\n")}\n</nav>`,
      css: `.navbar { display: flex; flex-wrap: wrap; gap: 20px; padding: 14px 20px; background: ${accent(d)}; }\n.navbar a { color: ${onAccent(d)}; text-decoration: none; }\n.navbar a:hover { text-decoration: underline; }`,
    }),
  },
  {
    id: "hero",
    name: "a welcome section",
    phrases: ["hero", "welcome section", "banner", "header", "heading", "title"],
    about: "An <h1> is the page's main heading. Use one per page, and <h2> for the sections below it.",
    mark: 'class="hero"',
    make: (d) => ({
      html: `<header class="hero">\n  <h1>${esc(d.title ? capital(d.title) : "Welcome")}</h1>\n  <p>Write a sentence here that says what this page is about.</p>\n</header>`,
      css: `.hero { padding: 48px 20px; text-align: center; }`,
    }),
  },
  {
    id: "counter",
    name: "a click counter",
    phrases: ["counter", "count click", "button count"],
    covers: ["button"],
    about: "A variable holds the count. Each click adds one and shows the new number.",
    mark: 'id="count"',
    make: (d) => ({
      html: `<section class="counter">\n  <p>Clicks: <strong id="count">0</strong></p>\n  <button id="count-up">Click me</button>\n  <button id="count-reset">Reset</button>\n</section>`,
      css: `.counter { text-align: center; }\n.counter button { background: ${accent(d)}; color: ${onAccent(d)}; }`,
      js: `let count = 0;\n\nfunction showCount() {\n  document.getElementById("count").textContent = count;\n}\n\ndocument.getElementById("count-up").addEventListener("click", function () {\n  count = count + 1;\n  showCount();\n});\n\ndocument.getElementById("count-reset").addEventListener("click", function () {\n  count = 0;\n  showCount();\n});`,
    }),
  },
  {
    id: "button",
    name: "a button",
    phrases: ["button"],
    about: "addEventListener runs a function each time the button is clicked.",
    mark: 'id="my-button"',
    make: (d) => ({
      html: `<button id="my-button">${esc(d.quotes[0] ?? "Click me")}</button>\n<p id="my-message"></p>`,
      css: `#my-button { background: ${accent(d)}; color: ${onAccent(d)}; }`,
      js: `document.getElementById("my-button").addEventListener("click", function () {\n  document.getElementById("my-message").textContent = ${JSON.stringify(d.quotes[1] ?? "You clicked the button!").replace(/</g, "\\u003c")};\n});`,
    }),
  },
  {
    id: "todo",
    name: "a to-do list",
    phrases: ["todo", "todo list", "task list", "checklist", "shopping list"],
    covers: ["list", "button", "form"],
    about: "The form adds an <li> to the list. Clicking a task crosses it out, and the small button removes it.",
    mark: 'id="todo-list"',
    make: (d) => ({
      html: `<section class="todo">\n  <h2>My list</h2>\n  <form id="todo-form">\n    <input id="todo-input" placeholder="Add something to do" aria-label="New task" required>\n    <button>Add</button>\n  </form>\n  <ul id="todo-list"></ul>\n</section>`,
      css: `.todo { max-width: 420px; margin: 0 auto; }\n.todo form { display: flex; gap: 8px; }\n.todo input { flex: 1; }\n.todo button { background: ${accent(d)}; color: ${onAccent(d)}; }\n.todo ul { padding: 0; list-style: none; }\n.todo li { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #ddd; }\n.todo span { cursor: pointer; }\n.todo .done { text-decoration: line-through; opacity: 0.6; }`,
      js: `const form = document.getElementById("todo-form");\nconst input = document.getElementById("todo-input");\nconst list = document.getElementById("todo-list");\n\nform.addEventListener("submit", function (event) {\n  event.preventDefault(); // Stops the page from reloading.\n  const item = document.createElement("li");\n  const text = document.createElement("span");\n  const remove = document.createElement("button");\n\n  text.textContent = input.value;\n  text.addEventListener("click", function () {\n    text.classList.toggle("done");\n  });\n\n  remove.textContent = "Remove";\n  remove.addEventListener("click", function () {\n    item.remove();\n  });\n\n  item.append(text, remove);\n  list.append(item);\n  input.value = "";\n});`,
    }),
  },
  {
    id: "signup",
    name: "a sign-up form",
    phrases: ["signup", "sign up", "register form", "registration form", "password form", "form validation", "validate form"],
    covers: ["form", "button"],
    about: "The script checks the two passwords before it accepts the form. A real site must check again on its server.",
    mark: 'id="signup-form"',
    make: (d) => ({
      html: `<form id="signup-form" class="form">\n  <h2>Sign up</h2>\n  <label>Email <input type="email" required></label>\n  <label>Password <input id="signup-password" type="password" minlength="8" required></label>\n  <label>Password again <input id="signup-again" type="password" required></label>\n  <button>Create account</button>\n  <p id="signup-message" role="status"></p>\n</form>`,
      css: FORM_CSS(d),
      js: `document.getElementById("signup-form").addEventListener("submit", function (event) {\n  event.preventDefault();\n  const password = document.getElementById("signup-password").value;\n  const again = document.getElementById("signup-again").value;\n  const message = document.getElementById("signup-message");\n\n  if (password !== again) {\n    message.textContent = "The passwords don't match.";\n    return;\n  }\n  // Send the details to your server here.\n  message.textContent = "That looks good!";\n});`,
    }),
  },
  {
    id: "login",
    name: "a login form",
    phrases: ["login"],
    covers: ["form", "button"],
    about: "This is only the form. Checking a password must happen on a server, because anyone can read a page's code.",
    mark: 'id="login-form"',
    make: (d) => ({
      html: `<form id="login-form" class="form">\n  <h2>Log in</h2>\n  <label>Email <input type="email" autocomplete="username" required></label>\n  <label>Password <input type="password" autocomplete="current-password" required></label>\n  <button>Log in</button>\n  <p id="login-message" role="status"></p>\n</form>`,
      css: FORM_CSS(d),
      js: `document.getElementById("login-form").addEventListener("submit", function (event) {\n  event.preventDefault();\n  // Send the details to your server here, and let it check them.\n  document.getElementById("login-message").textContent = "This form isn't connected to a server yet.";\n});`,
    }),
  },
  {
    id: "recolor",
    name: "a button that changes the background color",
    phrases: ["button change color", "button change background", "button random color", "color changer"],
    covers: ["button"],
    about: "Each click takes the next color from the array, and starts again after the last one.",
    mark: 'id="recolor"',
    make: () => ({
      html: `<button id="recolor">Change the color</button>`,
      js: `const colors = ["lightblue", "lightgreen", "lightyellow", "lightpink", "white"];\nlet next = 0;\n\ndocument.getElementById("recolor").addEventListener("click", function () {\n  document.body.style.background = colors[next];\n  next = (next + 1) % colors.length;\n});`,
    }),
  },
  {
    id: "dropdown",
    name: "a drop-down list",
    phrases: ["dropdown", "dropdown menu", "dropdown list", "select box"],
    about: "<select> makes the list, and each choice is an <option>.",
    mark: 'class="dropdown"',
    make: (d) => ({ html: `<label class="dropdown">Choose one\n  <select>\n${items(d, ["First", "Second", "Third"]).map((item) => `    <option>${item}</option>`).join("\n")}\n  </select>\n</label>` }),
  },
  {
    id: "link",
    name: "a link",
    phrases: ["link", "hyperlink"],
    about: "href holds the address the link goes to.",
    mark: 'class="link"',
    make: (d) => {
      const site = /\b(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[\w./-]*)?)/i.exec(d.text)?.[1] ?? "example.com";
      return { html: `<p><a class="link" href="https://${site}">${esc(d.quotes[0] ?? site)}</a></p>` };
    },
  },
  {
    id: "form",
    name: "a contact form",
    phrases: ["contact form", "form", "feedback form", "contact section"],
    covers: ["button"],
    about: "Each <label> names its box. The browser checks boxes marked required before the form is sent.",
    mark: 'id="contact-form"',
    make: (d) => ({
      html: `<form id="contact-form" class="form">\n  <h2>Contact us</h2>\n  <label>Name <input name="name" required></label>\n  <label>Email <input name="email" type="email" required></label>\n  <label>Message <textarea name="message" rows="4" required></textarea></label>\n  <button>Send</button>\n  <p id="contact-message" role="status"></p>\n</form>`,
      css: FORM_CSS(d),
      js: `document.getElementById("contact-form").addEventListener("submit", function (event) {\n  event.preventDefault();\n  // This only shows a message. Sending it needs a server or a form service.\n  document.getElementById("contact-message").textContent = "Thanks for your message!";\n  event.target.reset();\n});`,
    }),
  },
  {
    id: "gallery",
    name: "an image gallery",
    phrases: ["gallery", "photo gallery", "image grid", "photo grid"],
    covers: ["image"],
    about: "CSS grid fits as many pictures on each row as there is room for.",
    mark: 'class="gallery"',
    make: (d) => ({
      html: `<section class="gallery">\n${Array.from({ length: number(d, 6, 24) }, (_, i) => `  <img src="photo${i + 1}.jpg" alt="Describe photo ${i + 1}">`).join("\n")}\n</section>`,
      css: `.gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 12px; }\n.gallery img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 8px; background: #ddd; }`,
    }),
  },
  {
    id: "image",
    name: "an image",
    phrases: ["image", "picture", "photo"],
    about: "src says which picture to show, and alt describes it for people who can't see it.",
    mark: 'class="picture"',
    make: () => ({ html: `<img class="picture" src="photo.jpg" alt="Describe the picture here">`, css: `.picture { display: block; max-width: 100%; margin: 0 auto; border-radius: 8px; }` }),
  },
  {
    id: "cards",
    name: "a row of cards",
    phrases: ["card", "cards", "features section", "pricing", "products"],
    about: "CSS grid lines the cards up, and moves them onto new rows on small screens.",
    mark: 'class="cards"',
    make: (d) => ({
      html: `<section class="cards">\n${(d.items.length ? items(d, []) : Array.from({ length: number(d, 3, 12) }, (_, i) => `Card ${i + 1}`)).map((name) => `  <article class="card">\n    <h3>${name}</h3>\n    <p>Write something about this here.</p>\n  </article>`).join("\n")}\n</section>`,
      css: `.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; }\n.card { padding: 16px; border-top: 4px solid ${accent(d)}; border-radius: 8px; box-shadow: 0 2px 8px rgb(0 0 0 / 0.15); }`,
    }),
  },
  {
    id: "table",
    name: "a table",
    phrases: ["table"],
    about: "<tr> makes a row, <th> a heading cell and <td> an ordinary cell.",
    mark: "<table",
    make: (d) => {
      const rows = /(\d+)\s*rows?/i.exec(d.text)?.[1];
      const columns = /(\d+)\s*col/i.exec(d.text)?.[1];
      const names = d.items.length ? items(d, []) : Array.from({ length: Math.min(10, Math.max(1, Number(columns ?? 3))) }, (_, i) => `Column ${i + 1}`);
      const row = (cells: string[], tag: string) => `    <tr>${cells.map((cell) => `<${tag}>${cell}</${tag}>`).join("")}</tr>`;
      const body = Array.from({ length: Math.min(50, Math.max(1, Number(rows ?? 3))) }, (_, i) => row(names.map((_, j) => `Row ${i + 1}, cell ${j + 1}`), "td"));
      return {
        html: `<table>\n  <thead>\n${row(names, "th")}\n  </thead>\n  <tbody>\n${body.join("\n")}\n  </tbody>\n</table>`,
        css: `table { width: 100%; border-collapse: collapse; }\nth, td { padding: 8px 12px; border: 1px solid #ccc; text-align: left; }\nth { background: ${accent(d)}; color: ${onAccent(d)}; }`,
      };
    },
  },
  {
    id: "list",
    name: "a list",
    phrases: ["list", "bullet list", "bullet points", "numbered list"],
    about: "<ul> makes a list with bullets and <ol> a numbered one. Each item is an <li>.",
    mark: 'class="list"',
    make: (d) => {
      const tag = /number|order/i.test(d.text) ? "ol" : "ul";
      return { html: `<${tag} class="list">\n${items(d, ["First item", "Second item", "Third item"]).map((item) => `  <li>${item}</li>`).join("\n")}\n</${tag}>` };
    },
  },
  {
    id: "calculator",
    name: "a calculator",
    phrases: ["calculator", "calculate numbers"],
    covers: ["button", "form"],
    about: "The script reads both numbers, looks at the chosen sign, and shows the result.",
    mark: 'id="calc-form"',
    make: (d) => ({
      html: `<form id="calc-form" class="calculator">\n  <input id="calc-a" type="number" step="any" aria-label="First number" required>\n  <select id="calc-sign" aria-label="What to do">\n    <option>+</option>\n    <option>-</option>\n    <option>×</option>\n    <option>÷</option>\n  </select>\n  <input id="calc-b" type="number" step="any" aria-label="Second number" required>\n  <button>=</button>\n  <output id="calc-result"></output>\n</form>`,
      css: `.calculator { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: center; }\n.calculator input { width: 110px; }\n.calculator button { background: ${accent(d)}; color: ${onAccent(d)}; }\n.calculator output { font-size: 1.3em; font-weight: bold; }`,
      js: `document.getElementById("calc-form").addEventListener("submit", function (event) {\n  event.preventDefault();\n  const a = Number(document.getElementById("calc-a").value);\n  const b = Number(document.getElementById("calc-b").value);\n  const sign = document.getElementById("calc-sign").value;\n  let result;\n\n  if (sign === "+") result = a + b;\n  else if (sign === "-") result = a - b;\n  else if (sign === "×") result = a * b;\n  else if (b === 0) result = "Can't divide by 0";\n  else result = a / b;\n\n  document.getElementById("calc-result").textContent = result;\n});`,
    }),
  },
  {
    id: "clock",
    name: "a clock",
    phrases: ["clock", "current time", "show time"],
    about: "setInterval runs the function again every second.",
    mark: 'id="clock"',
    make: () => ({
      html: `<p id="clock" class="clock"></p>`,
      css: `.clock { font-size: 2.5em; text-align: center; font-variant-numeric: tabular-nums; }`,
      js: `function showTime() {\n  document.getElementById("clock").textContent = new Date().toLocaleTimeString();\n}\n\nshowTime();\nsetInterval(showTime, 1000);`,
    }),
  },
  {
    id: "countdown",
    name: "a countdown timer",
    phrases: ["countdown", "count down", "timer", "countdown timer"],
    covers: ["button", "counter"],
    about: "setInterval takes one second off at a time, and clearInterval stops it at zero.",
    mark: 'id="countdown"',
    make: (d) => {
      const seconds = number(d, 10, 86400) * (/\bmin/i.test(d.text) ? 60 : 1);
      return {
        html: `<section class="countdown">\n  <p id="countdown">${seconds}</p>\n  <button id="countdown-start">Start</button>\n</section>`,
        css: `.countdown { text-align: center; }\n.countdown p { font-size: 2.5em; margin: 0 0 12px; }\n.countdown button { background: ${accent(d)}; color: ${onAccent(d)}; }`,
        js: `const startAt = ${seconds};\nconst display = document.getElementById("countdown");\nlet timer;\n\ndocument.getElementById("countdown-start").addEventListener("click", function () {\n  let left = startAt;\n  clearInterval(timer);\n  display.textContent = left;\n  timer = setInterval(function () {\n    left = left - 1;\n    display.textContent = left;\n    if (left <= 0) {\n      clearInterval(timer);\n      display.textContent = "Time's up!";\n    }\n  }, 1000);\n});`,
      };
    },
  },
  {
    id: "stopwatch",
    name: "a stopwatch",
    phrases: ["stopwatch", "stop watch"],
    covers: ["button", "countdown"],
    about: "It notes when you pressed Start, and keeps showing how long ago that was.",
    mark: 'id="stopwatch"',
    make: (d) => ({
      html: `<section class="stopwatch">\n  <p id="stopwatch">0.0</p>\n  <button id="stopwatch-go">Start</button>\n  <button id="stopwatch-reset">Reset</button>\n</section>`,
      css: `.stopwatch { text-align: center; }\n.stopwatch p { font-size: 2.5em; margin: 0 0 12px; font-variant-numeric: tabular-nums; }\n.stopwatch button { background: ${accent(d)}; color: ${onAccent(d)}; }`,
      js: `const display = document.getElementById("stopwatch");\nconst go = document.getElementById("stopwatch-go");\nlet timer = null;\nlet before = 0; // Time from earlier runs, in milliseconds.\nlet startedAt = 0;\n\nfunction total() {\n  return before + (timer === null ? 0 : Date.now() - startedAt);\n}\n\nfunction show() {\n  display.textContent = (total() / 1000).toFixed(1);\n}\n\ngo.addEventListener("click", function () {\n  if (timer === null) {\n    startedAt = Date.now();\n    timer = setInterval(show, 100);\n    go.textContent = "Stop";\n  } else {\n    before = total();\n    clearInterval(timer);\n    timer = null;\n    go.textContent = "Start";\n  }\n});\n\ndocument.getElementById("stopwatch-reset").addEventListener("click", function () {\n  clearInterval(timer);\n  timer = null;\n  before = 0;\n  go.textContent = "Start";\n  show();\n});`,
    }),
  },
  {
    id: "quiz",
    name: "a quiz",
    phrases: ["quiz", "trivia", "multiple choice"],
    covers: ["button"],
    about: "The questions are in an array at the top of the script, so you can change them there.",
    mark: 'id="quiz"',
    make: (d) => ({
      html: `<section id="quiz" class="quiz">\n  <h2 id="quiz-question"></h2>\n  <div id="quiz-answers"></div>\n  <p id="quiz-score" role="status"></p>\n</section>`,
      css: `.quiz { max-width: 480px; margin: 0 auto; text-align: center; }\n.quiz button { display: block; width: 100%; margin: 8px 0; background: ${accent(d)}; color: ${onAccent(d)}; }`,
      js: `// "right" is the position of the correct answer, counted from 0.\nconst questions = [\n  { ask: "Which language styles a web page?", answers: ["HTML", "CSS", "SQL"], right: 1 },\n  { ask: "Which tag makes a link?", answers: ["<a>", "<p>", "<img>"], right: 0 },\n  { ask: "What is 7 x 6?", answers: ["36", "48", "42"], right: 2 }\n];\nlet current = 0;\nlet score = 0;\n\nfunction showQuestion() {\n  const answers = document.getElementById("quiz-answers");\n  answers.replaceChildren();\n  document.getElementById("quiz-score").textContent = "Score: " + score + " of " + questions.length;\n\n  if (current === questions.length) {\n    document.getElementById("quiz-question").textContent = "You finished the quiz!";\n    return;\n  }\n\n  const question = questions[current];\n  document.getElementById("quiz-question").textContent = question.ask;\n  question.answers.forEach(function (answer, index) {\n    const button = document.createElement("button");\n    button.textContent = answer;\n    button.addEventListener("click", function () {\n      if (index === question.right) score = score + 1;\n      current = current + 1;\n      showQuestion();\n    });\n    answers.append(button);\n  });\n}\n\nshowQuestion();`,
    }),
  },
  {
    id: "guess",
    name: "a number guessing game",
    phrases: ["guess number", "guessing game", "number game"],
    covers: ["button", "form"],
    about: "Math.random picks a secret number, and the script says whether each guess is too high or too low.",
    mark: 'id="guess-form"',
    make: (d) => {
      const top = Math.max(2, number(d.numbers.length > 1 ? { ...d, numbers: [Math.max(...d.numbers)] } : d, 100, 1_000_000));
      return {
        html: `<form id="guess-form" class="guess">\n  <p>I'm thinking of a number from 1 to ${top}.</p>\n  <input id="guess-input" type="number" min="1" max="${top}" aria-label="Your guess" required>\n  <button>Guess</button>\n  <p id="guess-message" role="status"></p>\n</form>`,
        css: `.guess { text-align: center; }\n.guess button { background: ${accent(d)}; color: ${onAccent(d)}; }`,
        js: `let secret = Math.floor(Math.random() * ${top}) + 1;\nlet tries = 0;\n\ndocument.getElementById("guess-form").addEventListener("submit", function (event) {\n  event.preventDefault();\n  const input = document.getElementById("guess-input");\n  const message = document.getElementById("guess-message");\n  const guess = Number(input.value);\n  tries = tries + 1;\n\n  if (guess < secret) message.textContent = "Too low!";\n  else if (guess > secret) message.textContent = "Too high!";\n  else {\n    message.textContent = "You got it in " + tries + " tries! I picked a new number.";\n    secret = Math.floor(Math.random() * ${top}) + 1;\n    tries = 0;\n  }\n  input.value = "";\n});`,
      };
    },
  },
  {
    id: "rps",
    name: "rock, paper, scissors",
    phrases: ["rock paper scissors"],
    covers: ["guess", "button"],
    about: "The computer picks at random. The \"beats\" object says which choice wins against which.",
    mark: 'id="rps"',
    make: (d) => ({
      html: `<section id="rps" class="rps">\n  <button>Rock</button>\n  <button>Paper</button>\n  <button>Scissors</button>\n  <p id="rps-result" role="status">Pick one!</p>\n</section>`,
      css: `.rps { text-align: center; }\n.rps button { background: ${accent(d)}; color: ${onAccent(d)}; }`,
      js: `const beats = { Rock: "Scissors", Paper: "Rock", Scissors: "Paper" };\nconst choices = Object.keys(beats);\n\ndocument.querySelectorAll("#rps button").forEach(function (button) {\n  button.addEventListener("click", function () {\n    const mine = button.textContent;\n    const theirs = choices[Math.floor(Math.random() * choices.length)];\n    let result = "You lose.";\n    if (mine === theirs) result = "It's a tie.";\n    else if (beats[mine] === theirs) result = "You win!";\n    document.getElementById("rps-result").textContent = "I picked " + theirs + ". " + result;\n  });\n});`,
    }),
  },
  {
    id: "dice",
    name: "a dice roller",
    phrases: ["dice", "die", "roll dice"],
    covers: ["button", "guess"],
    about: "Math.random gives a number from 0 up to 1, which the script turns into a whole number from 1 to 6.",
    mark: 'id="dice"',
    make: (d) => ({
      html: `<section class="dice">\n  <p id="dice">?</p>\n  <button id="dice-roll">Roll</button>\n</section>`,
      css: `.dice { text-align: center; }\n.dice p { font-size: 3em; margin: 0 0 12px; }\n.dice button { background: ${accent(d)}; color: ${onAccent(d)}; }`,
      js: `document.getElementById("dice-roll").addEventListener("click", function () {\n  document.getElementById("dice").textContent = Math.floor(Math.random() * 6) + 1;\n});`,
    }),
  },
  {
    id: "slideshow",
    name: "a slideshow",
    phrases: ["slideshow", "slide show", "carousel", "image slider", "slider"],
    covers: ["image", "gallery", "button"],
    about: "The script shows one picture at a time. The % sign makes it start again after the last one.",
    mark: 'id="slideshow"',
    make: (d) => ({
      html: `<section class="slideshow">\n  <img id="slideshow" alt="">\n  <div>\n    <button id="slide-back">Back</button>\n    <button id="slide-next">Next</button>\n  </div>\n</section>`,
      css: `.slideshow { max-width: 640px; margin: 0 auto; text-align: center; }\n.slideshow img { width: 100%; aspect-ratio: 16 / 9; object-fit: cover; background: #ddd; border-radius: 8px; }\n.slideshow button { background: ${accent(d)}; color: ${onAccent(d)}; }`,
      js: `const slides = [\n${Array.from({ length: number(d, 3, 20) }, (_, i) => `  { src: "photo${i + 1}.jpg", alt: "Describe photo ${i + 1}" }`).join(",\n")}\n];\nlet current = 0;\n\nfunction showSlide(step) {\n  current = (current + step + slides.length) % slides.length;\n  const picture = document.getElementById("slideshow");\n  picture.src = slides[current].src;\n  picture.alt = slides[current].alt;\n}\n\ndocument.getElementById("slide-back").addEventListener("click", function () { showSlide(-1); });\ndocument.getElementById("slide-next").addEventListener("click", function () { showSlide(1); });\nshowSlide(0);`,
    }),
  },
  {
    id: "popup",
    name: "a pop-up window",
    phrases: ["popup", "modal", "dialog"],
    covers: ["button"],
    about: "The <dialog> element opens with showModal(). A form with method=\"dialog\" closes it.",
    mark: 'id="popup"',
    make: (d) => ({
      html: `<button id="popup-open">${esc(d.quotes[1] ?? "Open")}</button>\n<dialog id="popup">\n  <p>${esc(d.quotes[0] ?? "Hello from the pop-up!")}</p>\n  <form method="dialog"><button>Close</button></form>\n</dialog>`,
      css: `#popup { border: 0; border-radius: 10px; padding: 24px; box-shadow: 0 8px 30px rgb(0 0 0 / 0.3); }\n#popup::backdrop { background: rgb(0 0 0 / 0.5); }`,
      js: `document.getElementById("popup-open").addEventListener("click", function () {\n  document.getElementById("popup").showModal();\n});`,
    }),
  },
  {
    id: "faq",
    name: "a questions and answers section",
    phrases: ["faq", "accordion", "questions answers", "collapsible", "expand collapse"],
    about: "<details> opens and closes by itself when its <summary> is clicked, so no script is needed.",
    mark: 'class="faq"',
    make: () => ({
      html: `<section class="faq">\n  <h2>Questions</h2>\n${["First", "Second", "Third"].map((n) => `  <details>\n    <summary>${n} question?</summary>\n    <p>Write the answer here.</p>\n  </details>`).join("\n")}\n</section>`,
      css: `.faq details { padding: 10px 0; border-bottom: 1px solid #ccc; }\n.faq summary { cursor: pointer; font-weight: bold; }`,
    }),
  },
  {
    id: "tabs",
    name: "tabs",
    phrases: ["tabs", "tab"],
    covers: ["button"],
    about: "Each button shows the section at the same position and hides the others.",
    mark: 'id="tabs"',
    make: (d) => {
      const names = items(d, ["One", "Two", "Three"]);
      return {
        html: `<section id="tabs" class="tabs">\n${names.map((name) => `  <button>${name}</button>`).join("\n")}\n${names.map((name) => `  <div>\n    <p>What goes in ${name}.</p>\n  </div>`).join("\n")}\n</section>`,
        css: `.tabs button { background: #ddd; color: black; }\n.tabs button.open { background: ${accent(d)}; color: ${onAccent(d)}; }\n.tabs div { padding: 12px; border: 1px solid #ccc; }`,
        js: `const buttons = document.querySelectorAll("#tabs button");\nconst sections = document.querySelectorAll("#tabs > div");\n\nfunction openTab(chosen) {\n  buttons.forEach(function (button, index) {\n    button.classList.toggle("open", index === chosen);\n    sections[index].hidden = index !== chosen;\n  });\n}\n\nbuttons.forEach(function (button, index) {\n  button.addEventListener("click", function () { openTab(index); });\n});\nopenTab(0);`,
      };
    },
  },
  {
    id: "dark",
    name: "a dark mode switch",
    phrases: ["dark mode", "light mode", "dark theme", "theme switch"],
    covers: ["button"],
    about: "The button adds or removes a class on <body>, and the CSS for that class changes the colours.",
    mark: 'id="dark-mode"',
    make: () => ({
      html: `<button id="dark-mode">Dark mode</button>`,
      css: `body.dark { background: #16191c; color: #eee; }`,
      js: `document.getElementById("dark-mode").addEventListener("click", function () {\n  document.body.classList.toggle("dark");\n});`,
    }),
  },
  {
    id: "search",
    name: "a searchable list",
    phrases: ["search list", "filter list", "search bar", "search box", "searchable"],
    covers: ["list", "form"],
    about: "Each time you type, the script hides the items that don't contain your text.",
    mark: 'id="search-box"',
    make: (d) => ({
      html: `<section class="search">\n  <input id="search-box" type="search" placeholder="Search" aria-label="Search">\n  <ul id="search-list">\n${items(d, ["Apple", "Banana", "Cherry", "Mango"]).map((item) => `    <li>${item}</li>`).join("\n")}\n  </ul>\n</section>`,
      js: `document.getElementById("search-box").addEventListener("input", function (event) {\n  const wanted = event.target.value.toLowerCase();\n  document.querySelectorAll("#search-list li").forEach(function (item) {\n    item.hidden = !item.textContent.toLowerCase().includes(wanted);\n  });\n});`,
    }),
  },
  {
    id: "quote",
    name: "a random message button",
    phrases: ["random quote", "quote generator", "random joke", "random fact", "random message", "compliment"],
    covers: ["button"],
    about: "The messages are in an array. The script picks one position at random.",
    mark: 'id="random-message"',
    make: (d) => ({
      html: `<section class="random">\n  <p id="random-message">Click the button!</p>\n  <button id="random-new">Another one</button>\n</section>`,
      css: `.random { text-align: center; }\n.random button { background: ${accent(d)}; color: ${onAccent(d)}; }`,
      js: `const messages = [\n  "Small steps still move you forward.",\n  "Every expert was once a beginner.",\n  "A bug is a lesson in disguise."\n];\n\ndocument.getElementById("random-new").addEventListener("click", function () {\n  const pick = Math.floor(Math.random() * messages.length);\n  document.getElementById("random-message").textContent = messages[pick];\n});`,
    }),
  },
  {
    id: "text",
    name: "a paragraph",
    phrases: ["paragraph", "text section", "about section", "about me"],
    about: "<p> holds a paragraph of text.",
    mark: 'class="about"',
    make: (d) => ({ html: `<section class="about">\n  <h2>About</h2>\n  <p>${esc(d.quotes[0] ?? "Write a few sentences here.")}</p>\n</section>` }),
  },
  {
    id: "footer",
    name: "a footer",
    phrases: ["footer"],
    about: "<footer> holds the small print at the bottom of a page.",
    mark: "<footer",
    make: (d) => ({
      html: `<footer>\n  <p>&copy; ${new Date().getFullYear()} ${esc(d.title ? capital(d.title) : "My website")}</p>\n</footer>`,
      css: `footer { margin-top: 40px; padding: 16px; text-align: center; border-top: 1px solid #ccc; }`,
    }),
  },
];

function FORM_CSS(d: Details) {
  return `.form { display: grid; gap: 12px; max-width: 420px; margin: 0 auto; }\n.form label { display: grid; gap: 4px; }\n.form button { background: ${accent(d)}; color: ${onAccent(d)}; }`;
}

const indent = (text: string, by: number) => text.replace(/^(?=.)/gm, " ".repeat(by));
const script = (js: string) => `<script>\n{\n${indent(js, 2)}\n}\n</script>`;

const BASE_CSS = `body { max-width: 960px; margin: 0 auto; padding: 0 16px 24px; font-family: system-ui, sans-serif; line-height: 1.5; }
button { padding: 8px 16px; border: 0; border-radius: 6px; font: inherit; cursor: pointer; }
input, textarea, select { padding: 8px; border: 1px solid #aaa; border-radius: 6px; font: inherit; }
body > * + * { margin-top: 24px; }`;

export const newPage = (title: string) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escTitle(title)}</title>
  <style>
${indent(BASE_CSS, 4)}
  </style>
</head>
<body>
</body>
</html>
`;
const escTitle = (title: string) => esc(capital(title));

/** Puts text in just before the last place a tag appears. Returns undefined if the tag isn't there. */
function before(page: string, tag: string, text: string): string | undefined {
  const at = page.toLowerCase().lastIndexOf(tag);
  if (at < 0) return undefined;
  const line = page.lastIndexOf("\n", at) + 1;
  const start = page.slice(line, at).trim() ? at : line;
  return `${page.slice(0, start)}${start === at ? "\n" : ""}${text}\n${page.slice(start)}`;
}

/** Adds CSS to the page's own <style>, or gives it one. */
export function addCss(page: string, css: string): string {
  return before(page, "</style>", indent(css, 4)) ?? before(page, "</head>", `  <style>\n${indent(css, 4)}\n  </style>`) ?? `<style>\n${css}\n</style>\n${page}`;
}

export function addPart(page: string, part: Part, place?: "top"): string {
  let next = page;
  const body = /<body\b[^>]*>[^\S\n]*\n?/i.exec(next);
  if (place === "top" && body) {
    const at = body.index + body[0].length;
    next = `${next.slice(0, at)}${body[0].endsWith("\n") ? "" : "\n"}${indent(part.html, 2)}\n${next.slice(at)}`;
  } else next = before(next, "</body>", indent(part.html, 2)) ?? `${next.replace(/\s*$/, next.trim() ? "\n" : "")}${part.html}\n`;
  if (part.js) next = before(next, "</body>", indent(script(part.js), 2)) ?? `${next}${script(part.js)}\n`;
  return part.css ? addCss(next, part.css) : next;
}

/** One part by itself, for the middle of a file or the chat. */
export const asSnippet = ({ html, css, js }: Part) => [css && `<style>\n${css}\n</style>`, html, js && script(js)].filter(Boolean).join("\n");
