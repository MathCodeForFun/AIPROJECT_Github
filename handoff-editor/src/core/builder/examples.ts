/**
 * What the Code Builder's model learns from: different ways to ask for each thing, all written for Handoff.
 * The `phrases` in page.ts and functions.ts are added to these. After a change, run `npm run train`.
 * Don't copy requests here from test/requests.ts. They measure how the model does on wording it has never seen.
 */

/** Page parts, as things that can follow "add". */
export const PAGE_EXAMPLES: Record<string, string[]> = {
  navbar: ["links across the top", "a bar at the top with links", "a menu at the top of the page", "site navigation", "a row of links to my other pages", "a top menu", "page links in a bar", "something to move between pages", "a sticky top bar"],
  hero: ["a big title at the top", "a welcome message", "a headline", "an intro at the top", "a large heading with a short introduction", "a page title", "a greeting banner", "a landing section"],
  counter: ["a button that counts clicks", "a number that goes up when clicked", "a click counter", "something that counts how many times I press it", "a tally that goes up by one", "a plus one button", "a score that increases on each click", "a button that adds one every time", "a count of button presses"],
  button: ["a button that says hello", "a button that shows a message", "something to click", "a clickable button", "a button I can press", "a submit button", "a big round button"],
  todo: ["a list of tasks I can tick off", "a list where I can add and remove things", "a grocery list", "a task tracker", "a chore list", "a list of things to do", "a list to keep track of my homework", "a planner for my tasks", "a place to write down tasks and check them off", "a reminder list"],
  signup: ["a form to create an account", "a registration page", "an account creation form", "a form where new users register", "a join form with a password", "a new account form with email and password", "a form that checks both passwords match", "a place for people to register"],
  login: ["a form with username and password", "a login box", "a form where users log in", "a login screen", "a place to enter my username and password", "a form for members to get into their account"],
  recolor: ["a button that changes the background color", "a button to switch the page color", "something that changes the background when clicked", "a button that makes the page a different color", "a random color button", "a color switcher", "a background color changer"],
  dropdown: ["a select menu", "a list that opens when clicked to pick one option", "a box to pick one option from", "a menu to choose a country", "a dropdown with choices", "a picker with several options", "an option selector"],
  link: ["a link to another site", "a link to google", "a clickable address", "text that opens another page", "a url people can click", "a link to my channel", "a hyperlink to a website"],
  form: ["a form to send me a message", "a way for people to contact me", "a message form with name and email", "a place where visitors can write to me", "a feedback box", "an enquiry form", "a form with a name and email field", "a get in touch section", "a comment form"],
  gallery: ["a grid of photos", "lots of pictures in rows", "a photo album", "a collection of images", "a wall of pictures", "my vacation photos in a grid", "a section showing many images", "several photos side by side", "an image collection"],
  image: ["a picture of my dog", "a photo of a beach", "one image", "a picture", "an image of a cat", "a logo image", "a photo of me"],
  cards: ["boxes showing my products", "three boxes side by side with text", "a section with our services", "price plans in boxes", "product cards", "team member boxes", "a grid of boxes with titles", "a features list in boxes", "a pricing section"],
  table: ["a table with rows and columns", "a grid of data with rows and columns", "a timetable", "a schedule in rows and columns", "a spreadsheet like grid", "a chart of data with columns", "a table of scores", "a class schedule table"],
  list: ["a list of my favorite foods", "bullet points", "some bullets about me", "a numbered list of steps", "an ordered list", "a list of hobbies", "a bulleted list", "a list of ingredients"],
  calculator: ["something that does math", "a tool to add and multiply numbers", "a tool for doing sums", "a math calculator", "a box where I type two numbers and get the answer", "an adding machine", "a calculator that can divide", "a page that works out sums"],
  clock: ["the time right now", "a live clock", "a digital clock", "something that tells the time", "the current time on the page", "a ticking clock", "a display of what time it is"],
  countdown: ["a timer that counts down", "a countdown to zero", "a timer for my eggs", "a 30 second timer", "something that counts down the seconds", "a kitchen timer", "a timer that stops at zero", "seconds left until time is up", "a 5 minute timer"],
  stopwatch: ["a timer that counts up", "something to time how long I run", "a start stop timer", "a lap timer", "a way to measure how long something takes", "a timer with start stop and reset", "a race timer"],
  quiz: ["questions with answers to choose from", "a test with questions and a score", "a multiple choice test", "a trivia game", "some questions that keep score", "a question game", "a quiz about animals", "a test for my friends about history"],
  guess: ["a game where you guess the number", "a game where the computer picks a secret number", "a guessing game with numbers", "a higher or lower game", "a game that says too high or too low", "a guess my number game", "a number guessing game"],
  rps: ["rock paper scissors", "a rock paper scissors game", "a game of rock paper scissors against the computer", "paper scissors rock", "a scissors paper stone game"],
  dice: ["something that rolls a die", "a dice roller", "a virtual dice", "a six sided die", "a button to roll the dice", "a dice game", "a dice for my board game", "a random number from a die"],
  slideshow: ["pictures that change one after another", "a picture viewer with next and back", "photos I can flip through", "an image carousel", "a rotating banner of images", "a slider with my photos", "pictures with next and previous buttons", "a slide show of my trip"],
  popup: ["a window that opens over the page", "a message box that pops open", "an overlay with a message", "a modal window", "a box that appears on top when clicked", "a dialog box", "an alert window with a close button"],
  faq: ["common questions with answers that open", "a section with questions that expand", "frequently asked questions", "answers that show when you click the question", "a help section with questions and answers", "a section that folds open and closed", "an expandable section"],
  tabs: ["tabs to switch between sections", "sections you can switch between with tabs", "a tabbed section", "three tabs", "a tab bar with content", "tabbed content"],
  dark: ["a switch for dark mode", "a dark theme button", "a night mode", "a button to make the page dark", "a light and dark switch", "a toggle between light and dark", "a theme toggle"],
  search: ["a box that filters a list as I type", "a way to search my list", "a list I can search", "a search field", "a box to find things in a list", "a live filter", "a search for names"],
  quote: ["a button that shows a random quote", "something that tells jokes", "an inspirational quote machine", "a random fact button", "a joke generator", "a daily motivation message", "a fortune cookie", "a magic 8 ball that gives answers", "a quote of the day"],
  text: ["some text", "a section about me", "some text about our company", "a paragraph about my school", "a short biography", "an about us section", "a block of text", "a few sentences about myself"],
  footer: ["a bar at the bottom", "copyright at the bottom of the page", "a copyright notice", "the bottom section of the page", "small print at the bottom", "a page footer with my name"],
};

/** Functions, as what they do. They can follow "a function that" or "code to". */
export const FUNCTION_EXAMPLES: Record<string, string[]> = {
  hello: ["print hello", "greet a person by name", "say hi to the user", "say hello to someone", "show hello world", "welcome a user by name"],
  sum: ["add two numbers", "add up a list of numbers", "total an array", "find the total of some prices", "add numbers together", "sum all the values", "work out the total cost", "add everything in a list"],
  average: ["find the average", "calculate the mean", "work out the average score", "get the mean of a list", "average some grades", "find the mean value"],
  largest: ["find the biggest number", "get the highest value", "return the max of an array", "find the greatest number in a list", "pick the largest value", "find the top score"],
  smallest: ["find the smallest number", "get the lowest value", "return the min of an array", "find the least number in a list", "pick the smallest value", "find the cheapest price"],
  sort: ["sort a list", "put numbers in order", "arrange names alphabetically", "order items from low to high", "sort numbers from highest to lowest", "sort users by age", "rank scores in order", "arrange a list from smallest to largest", "sort by date"],
  even: ["get the even numbers", "check if a number is even", "keep only even values", "list all even numbers", "filter out everything except even numbers"],
  odd: ["get the odd numbers", "check if a number is odd", "keep only odd values", "list all odd numbers", "find odd numbers in a list"],
  reverse: ["reverse a string", "flip a word backwards", "turn text around", "write a word backwards", "reverse the letters", "spell something backwards"],
  palindrome: ["check for a palindrome", "check if a word is the same forwards and backwards", "test if text reads the same backwards", "see if a word is the same in reverse"],
  factorial: ["calculate a factorial", "work out the factorial of a number", "multiply all numbers from 1 to n", "find n factorial"],
  fibonacci: ["print the fibonacci sequence", "list fibonacci numbers", "make the fibonacci series", "generate the first ten fibonacci numbers", "make a sequence where each number is the sum of the two before"],
  prime: ["check if a number is prime", "test for prime numbers", "see if a number only divides by itself and one", "tell if 17 is prime", "find out whether something is a prime"],
  fizzbuzz: ["play fizzbuzz", "solve fizz buzz", "do the fizzbuzz challenge", "print fizz for 3 and buzz for 5"],
  vowels: ["count the vowels", "find how many vowels are in a word", "count a e i o u in text", "get the number of vowels"],
  words: ["count the words", "find how many words are in a sentence", "get the word count of some text", "count words in an essay", "tell the number of words"],
  capitalize: ["make the first letter of every word a capital", "capitalize a name", "turn text into title case", "uppercase the first letter", "put capital letters on each word"],
  unique: ["remove duplicates from a list", "delete repeated items", "keep only unique values", "get rid of repeats in an array", "remove doubles from a list", "find the distinct values"],
  random: ["pick a random number", "generate a random number between 1 and 100", "give me a random integer", "choose a number at random", "make random numbers"],
  celsius: ["convert fahrenheit to celsius", "change fahrenheit into celsius", "turn a temperature in f to c", "get celsius from fahrenheit"],
  fahrenheit: ["convert celsius to fahrenheit", "change celsius into fahrenheit", "turn a temperature in c to f", "get fahrenheit from celsius"],
  leap: ["check for a leap year", "test if a year is a leap year", "see if a year has 366 days", "tell whether february has 29 days"],
  email: ["check if an email is valid", "validate an email address", "test that an email is real", "see if text is an email address", "verify an email"],
  multiplication: ["print the times table", "show the 7 times table", "make a multiplication table", "list multiples of a number", "write out the times tables"],
  shuffle: ["shuffle a list", "mix up an array", "put items in random order", "shuffle a deck of cards", "randomize the order of names", "scramble a list"],
  loop: ["count from 1 to 10", "loop from 1 to 20", "print the numbers 1 to 100", "repeat something 5 times", "write a for loop", "count backwards from 10 to 1", "print every number up to 50"],
  fetch: ["get data from an api", "download json", "load data from a url", "call a web api", "fetch json from a server", "request data from a website address"],
};

/** Things it has no code for, so it learns to say no instead of picking the nearest thing. */
export const UNKNOWN: string[] = [
  "a snake game", "tic tac toe", "a chess game", "a tetris game", "a racing game", "a platform game", "a card game", "pong", "a maze game", "a hangman game", "a memory matching game", "a shooting game", "a word game", "a flappy bird game", "minesweeper", "a game like mario", "a multiplayer game", "a 3d game",
  "a video player", "a music player", "a video of my trip", "a sound effect", "a background song", "a piano", "a drawing app", "a paint program", "a map of my town", "a google map", "a weather app", "the weather forecast", "a calendar", "a date picker", "a chat room", "a chat bot", "a social network", "a messaging app", "a shopping cart", "a checkout page with payments", "a stock price tracker", "a currency converter", "a translator", "a bar chart", "a pie chart", "a graph of sales", "a progress bar", "a loading spinner", "an animation", "a falling snow effect", "a star rating", "a file uploader", "a camera app", "a qr code", "a barcode scanner", "a voice recorder", "a text editor", "a spell checker", "a password manager", "a notes app that syncs", "a budget planner with graphs", "a recipe finder", "a phone app", "a discord bot", "a browser extension", "a robot", "a virus scanner", "an operating system", "a compiler",
  "connect to a database", "save data to a server", "send an email", "read a file", "write to a file", "encrypt a message", "hash a password", "merge two objects", "search a binary tree", "find the shortest path in a graph", "solve a sudoku", "solve an equation", "draw a circle", "play a sound", "parse a csv file", "resize an image", "scrape a website", "translate text to spanish", "summarize an article", "detect faces in a photo", "predict the weather", "train a neural network", "compress a file", "generate a pdf", "schedule a job", "log errors", "deploy my site", "install a package", "calculate the area of a circle", "convert miles to kilometers", "convert money", "find a word in a file", "roman numerals", "calculate my age", "find the square root", "check my spelling", "connect to bluetooth", "write a poem", "write a story", "do my homework", "tell me about history", "make it better", "make it look nice", "finish this", "do something cool", "test my code", "explain my code", "clean up the code",
];
