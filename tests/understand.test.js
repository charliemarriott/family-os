// Things a family might really type, and what Family OS should make of them.
//
// Each line is what was typed, then what should come out. It's all made up. "Now"
// is Wednesday 6 May 2026, 9am, and it's Charlie typing unless a line says otherwise.
// Found something it gets wrong? Add a line here first, then fix the rules.

import test from 'node:test';
import assert from 'node:assert/strict';
import { understand, withAnswer } from '../js/understand.js';
import { parseLetter } from '../js/parser.js';
import { aisleFor } from '../js/shared/aisles.js';

const people = [
  { id: 'mum', name: 'Mum', role: 'parent' }, { id: 'dad', name: 'Dad', role: 'parent' },
  { id: 'charlie', name: 'Charlie', role: 'child', independent: true },
  { id: 'harry', name: 'Harry', role: 'child' }, { id: 'monty', name: 'Monty', role: 'child' },
];
const now = new Date(2026, 4, 6, 9, 0).getTime();
const ctx = (meId = 'charlie') => ({ people, meId, now });
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const day = (ms) => { const d = new Date(ms); return `${DAYS[d.getDay()]} ${d.getDate()}/${d.getMonth() + 1}`; };
const time = (ms) => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
const last = (ms) => ms - 12 * 3600e3;

function when(e) {
  if (e.allDay) return day(last(e.end)) === day(e.start) ? day(e.start) : `${day(e.start)} to ${day(last(e.end))}`;
  return `${day(e.start)} ${time(e.start)}-${time(e.end)}`;
}
function show(r) {
  switch (r.type) {
    case 'event': return `event: ${r.title} | ${r.people.join('+')} | ${when(r)}${r.repeat ? ` | every ${r.repeat}` : ''}${r.more?.length ? ` and ${r.more.map((x) => day(x.start)).join(', ')}` : ''}${r.repeatUntil ? ` until ${day(r.repeatUntil)}` : ''}${r.notes ? ` | ${r.notes}` : ''}`;
    case 'relay': return `${r.self ? 'to-do' : `${r.kind} ${r.to.join('+')}`}: ${r.text}${r.notBefore ? ` | ${r.exact ? 'at' : 'from'} ${day(r.notBefore)} ${time(r.notBefore)}` : ''}${r.urgent ? ' | urgent' : ''}${r.plan ? ` | if yes: ${r.plan.title}, ${when(r.plan)}` : ''}`;
    case 'unsure': return `asks: ${r.question} [${r.options.map((o) => o.label).join(' / ')}]`;
    case 'change': return `${r.op}: ${r.about}${r.date === null ? '' : ` | ${day(r.date)}`}${r.to ? ` | to ${r.to}` : ''}`;
    case 'shop': case 'shop-off': return `${r.type}: ${r.items.join(', ')}`;
    case 'meal': return `dinner: ${r.title} | ${day(r.date)}`;
    case 'countdown': return `countdown: ${r.title} | ${day(r.date)}`;
    default: return r.reason === 'chat' ? 'chat' : r.reason || r.type;
  }
}

const SAID = {
  'Everyday things (Mum typing)': [
    ['Harry dentist Thursday 3pm', 'event: Dentist | harry | Thu 7/5 15:00-16:00'],
    ['harrys dentist thurs 3pm', 'event: Dentist | harry | Thu 7/5 15:00-16:00'],
    ['Harry dentits thrusday half 3', 'event: Dentist | harry | Thu 7/5 15:30-16:30'],
    ['monty swimming tmrw quarter past 4', 'event: Swimming | monty | Thu 7/5 16:15-17:15'],
    ['parents evening thursday 6pm', 'event: Parents evening | mum | Thu 7/5 18:00-19:00'],
    ['Parents evening Thursday', 'event: Parents evening | mum | Thu 7/5'],
    ['mums birthday 12 march', 'event: Mum’s birthday | mum | Fri 12/3 | every year'],
    ['Dad has booked the dentist for Harry on Friday at 9am', 'event: Dentist | harry | Fri 8/5 9:00-10:00'],
    ['harry birthday 3 june', 'event: Harry’s birthday | harry | Wed 3/6 | every year'],
    ['Dad\'s 50th 14 june', 'event: 50th | dad | Sun 14/6'],
    ['dinner at 7 tomorrow', 'event: Dinner | mum | Thu 7/5 19:00-20:00'],
    ['tonight at 8 cinema with Dad', 'event: Cinema with Dad | mum+dad | Wed 6/5 20:00-21:00'],
    ['pick monty up from school at 3.30', 'event: Pick monty up from school | monty | Wed 6/5 15:30-16:30'],
    ['football 4.30-5.30 friday', 'event: Football | mum | Fri 8/5 16:30-17:30'],
    ['flight at 6 on friday', 'asks: Is that 6am or 6pm? [6am / 6pm]'],
    ['swimming saturday at 8', 'asks: Is that 8am or 8pm? [8am / 8pm]'],
    ['swimming next friday 4pm', 'asks: Which Friday? [Friday 8 May / Friday 15 May]'],
    ['dentist wednesday 3pm', 'asks: Today’s Wednesday. Do you mean today or next week? [Today / Wednesday 13 May]'],
    ['bbq at the weekend', 'asks: Which day? [Saturday 9 May / Sunday 10 May / Both days]'],
    ['gran coming to stay next week', 'asks: Which day next week? [Monday 11 May / Tuesday 12 May / Wednesday 13 May / Thursday 14 May / Friday 15 May / All week]'],
    ['Cornwall 14-21 August', 'event: Cornwall | mum | Fri 14/8 to Fri 21/8'],
    ['we\'re in Cornwall from 14th to 21st august', 'event: In Cornwall | all | Fri 14/8 to Fri 21/8'],
    ['camping fri to sun', 'event: Camping | mum | Fri 8/5 to Sun 10/5'],
    ['dentist 31 june 3pm', 'asks: There’s no 31 June. Which day is it? [Tuesday 30 June / Wednesday 1 July]'],
    ['dentist friday 14 may 3pm', 'asks: The 14th is a Thursday, not a Friday. Which is it? [Thursday 14 May / Friday 15 May]'],
    ['sun cream', 'shop: sun cream'],
    ['buy sun cream', 'shop: sun cream'],
    ['order sat nav', 'to-do: to order sat nav'],
    ['I\'ve got the dentist on Friday at 10', 'event: Dentist | mum | Fri 8/5 10:00-11:00'],
    ['I\'m working late Thursday', 'event: Working late | mum | Thu 7/5'],
    ['we\'re at Gran\'s on Sunday', 'event: At Gran\'s | all | Sun 10/5'],
    ['lunch with dad friday 1pm', 'event: Lunch with dad | mum+dad | Fri 8/5 13:00-14:00'],
    ['Harry needs new shoes', 'asks: Where shall I put that? [Shopping list / My to-dos]'],
    ['Monty needs a haircut', 'to-do: to sort out: Monty needs a haircut'],
    ['Harry needs to tidy his room', 'remind harry: to tidy his room'],
    ['Harry to take the bins out by Friday', 'remind harry: to take the bins out by Friday'],
    ['Harry to dentist Thursday 3pm', 'event: Dentist | harry | Thu 7/5 15:00-16:00'],
    ['Mum has to work late Thursday', 'event: Work late | mum | Thu 7/5'],
    ['I need to ring the bank tomorrow', 'to-do: to ring the bank | from Thu 7/5 8:00'],
    ['I need to ring the bank tomorrow at 10', 'to-do: to ring the bank | at Thu 7/5 10:00'],
    ['remind me to call the plumber tomorrow at 10', 'to-do: to call the plumber | at Thu 7/5 10:00'],
    ['remind me at 5 to put the oven on', 'to-do: to put the oven on | at Wed 6/5 17:00'],
    ['remind me in 20 minutes to check the oven', 'to-do: to check the oven | at Wed 6/5 9:20'],
    ['remind me tomorrow about the parcel', 'to-do: about the parcel | from Thu 7/5 8:00'],
    ['remind harry to take the bins out tonight', 'remind harry: to take the bins out tonight | from Wed 6/5 19:00'],
    ['remind mum about Harry\'s dentist on Thursday', 'to-do: about Harry\'s dentist on Thursday'],
    ['remind dad to post the letter by friday', 'remind dad: to post the letter by friday'],
    ['tell dad the dentist is thursday at 3', 'tell dad: the dentist is thursday at 3'],
    ['tell everyone dinner\'s at 7', 'tell dad+charlie+harry+monty: dinner\'s at 7'],
    ['tell the kids tea is ready', 'tell harry+monty: tea is ready'],
    ['let dad know I\'m running late', 'tell dad: I\'m running late'],
    ['ask gran about sunday lunch', 'to-do: to ask gran about sunday lunch'],
    ['text sarah about the party', 'to-do: to text sarah about the party'],
    ['tell hary his kit is in the car', 'tell harry: his kit is in the car'],
    ['mum can you pick me up at 5', 'event: Can you pick me up | mum | Wed 6/5 17:00-18:00'],
    ['Dad can I go to Sam\'s on Saturday?', 'ask dad: if I can go to Sam\'s on Saturday | if yes: Go to Sam\'s, Sat 9/5'],
    ['can someone pick me up from the station at 5', 'ask dad: to pick me up from the station at 5'],
    ['can dad pick me up from the station friday at 5?', 'ask dad: to pick me up from the station friday at 5 | if yes: Pick Mum up from the station, Fri 8/5 17:00-18:00'],
    ['make sure Harry does his homework', 'remind harry: to do his homework'],
    ['cancel the dentist on Thursday', 'cancel: dentist | Thu 7/5'],
    ['football\'s cancelled', 'cancel: football'],
    ['move swimming to 5pm', 'move: swimming | to 5pm'],
    ['no swimming this week', 'cancel: swimming'],
    ['cancel netflix subscription', 'to-do: to cancel netflix subscription'],
    ['we need milk', 'shop: milk'],
    ['milk', 'shop: milk'],
    ['milk, eggs and bread', 'shop: milk, eggs, bread'],
    ['we need to talk about the summer', 'to-do: to talk about the summer'],
    ['we need a babysitter friday', 'event: Need a babysitter | all | Fri 8/5'],
    ['buy Harry a birthday present by Friday', 'to-do: to buy Harry a birthday present by Friday'],
    ['we\'re out of loo roll and fish fingers', 'shop: loo roll, fish fingers'],
    ['add milk to the list please', 'shop: milk'],
    ['can you add milk and eggs to the shopping list?', 'shop: milk, eggs'],
    ['add milk', 'shop: milk'],
    ['add batteries and a birthday card', 'shop: batteries, birthday card'],
    ['take milk off the list', 'shop-off: milk'],
    ['got the milk', 'shop-off: milk'],
    ['ask mum what\'s for dinner', 'to-do: to ask mum what\'s for dinner'],
    ['whats for tea', 'question'],
    ['what\'s for dinner friday?', 'question'],
    ['fish and chips for tea friday', 'dinner: fish and chips | Fri 8/5'],
    ['dinner friday lasagne', 'dinner: lasagne | Fri 8/5'],
    ['tea tonight is pasta', 'dinner: pasta | Wed 6/5'],
    ['gran round for dinner sunday', 'event: Gran round for dinner | mum | Sun 10/5'],
    ['dinner saturday at nando\'s 7pm', 'event: Dinner at nando\'s | mum | Sat 9/5 19:00-20:00'],
    ['out for dinner friday', 'event: Out for dinner | mum | Fri 8/5'],
    ['pizza for tea', 'dinner: pizza | Wed 6/5'],
    ['countdown to Cornwall 14 August', 'countdown: Cornwall | Fri 14/8'],
    ['countdown to christmas', 'countdown: Christmas | Fri 25/12'],
    ['Harry is allergic to nuts', 'asks: What shall I do with that? [Remember it / Tell everyone / Make it a to-do]'],
    ['hello', 'chat'],
    ['thanks!', 'chat'],
    ['dentist', 'asks: When is the dentist? [Not sure yet, make it a to-do]'],
    ['asdf', 'asks: What shall I do with “asdf”? [Shopping list / My to-dos]'],
    ['book MOT', 'to-do: to book MOT'],
    ['bins', 'asks: What shall I do with “bins”? [Shopping list / My to-dos]'],
    ['thursday 3pm', 'asks: What’s happening then? []'],
    ['harry thursday 3pm', 'asks: What’s happening then? []'],
    ['is harry free friday', 'question'],
    ['have a haircut friday 2pm', 'event: Haircut | mum | Fri 8/5 14:00-15:00'],
    ['do the bins', 'to-do: to do the bins'],
    ['any milk left', 'question'],
    ['Harry football yesterday', 'asks: That’s already been. When should it be? [Just remember it]'],
    ['do the ironing', 'to-do: to do the ironing'],
    ['pay window cleaner friday', 'to-do: to pay window cleaner | from Fri 8/5 8:00'],
    ['take bins out tonight', 'to-do: to take bins out tonight | from Wed 6/5 19:00'],
  ],
  'All sorts': [
    ['ask mum about my black tie', 'ask mum: about my black tie'],
    ['ask mum and dad if I can have a party on the 20th', 'ask mum+dad: if I can have a party on the 20th | if yes: Have a party, Wed 20/5'],
    ['ask mum for £10 for the trip on friday', 'ask mum: for £10 for the trip on friday'],
    ['mum please can you wash my kit', 'ask mum: to wash my kit'],
    ['can u ask dad to pick me up at half 5 tomorrow', 'ask dad: to pick me up at 5:30 tomorrow | if yes: Pick Charlie up, Thu 7/5 17:30-18:30'],
    ['Harry dentist Thursday 3pm and Monty swimming Friday 4pm', 'event: Dentist | harry | Thu 7/5 15:00-16:00', 'event: Swimming | monty | Fri 8/5 16:00-17:00'],
    ['harry has football tuesday and swimming thursday', 'event: Football | harry | Tue 12/5', 'event: Swimming | harry | Thu 7/5'],
    ['harry has dentist at 3 and football at 5 on friday', 'event: Dentist | harry | Fri 8/5 15:00-16:00', 'event: Football | harry | Fri 8/5 17:00-18:00'],
    ['football tuesday and thursday 4pm', 'event: Football | charlie | Tue 12/5 16:00-17:00', 'event: Football | charlie | Thu 7/5 16:00-17:00'],
    ['swimming every monday and wednesday 5pm until 17 july', 'event: Swimming | charlie | Mon 11/5 17:00-18:00 | every week and Wed 13/5 until Fri 17/7'],
    ['harry training wednesdays 6pm until easter', 'event: Training | harry | Wed 6/5 18:00-19:00 | every week until Sun 28/3'],
    ['harry training wednesdays 6pm until christmas', 'event: Training | harry | Wed 6/5 18:00-19:00 | every week until Fri 25/12'],
    ['harry training wednesdays 6pm until the end of the year', 'event: Training | harry | Wed 6/5 18:00-19:00 | every week until Thu 31/12'],
    ['harry training wednesdays 6pm until new year', 'event: Training | harry | Wed 6/5 18:00-19:00 | every week until Thu 31/12'],
    ['harry training wednesdays 6pm until further notice', 'event: Training | harry | Wed 6/5 18:00-19:00 | every week'],
    ['harry training wednesdays 6pm until half term', 'asks: I don’t know when half term is. When does it stop? [Keep it going for now]'],
    ['harry training wednesdays 6pm until the end of term', 'asks: I don’t know when the end of term is. When does it stop? [Keep it going for now]'],
    ['swimming mondays and wednesdays at 5 until july', 'event: Swimming | charlie | Mon 11/5 17:00-18:00 | every week and Wed 13/5 until Fri 31/7'],
    ['dentist thursday 3pm, remind dad to get petrol, we need milk and bread', 'event: Dentist | charlie | Thu 7/5 15:00-16:00', 'remind dad: to get petrol', 'shop: milk, bread'],
    ['Harry dentist Thursday 3pm. He needs his retainer.', 'event: Dentist | harry | Thu 7/5 15:00-16:00 | He needs his retainer.'],
    ['tell mum I\'m at Sam\'s and I\'ll be home at 6', 'tell mum: I\'m at Sam\'s and I\'ll be home at 6'],
    ['tell mum I\'ll be late and remind harry to feed the dog', 'tell mum: I\'ll be late', 'remind harry: to feed the dog'],
    ['remind Harry to do his homework and pack his bag', 'remind harry: to do his homework and pack his bag'],
    ['remind harry to feed the dog and monty to tidy his room', 'remind harry: to feed the dog', 'remind monty: to tidy his room'],
    ['ask dad to pick me up at 5 and tell mum I\'ll be late', 'ask dad: to pick me up at 5', 'tell mum: I\'ll be late'],
    ['buy milk and ring the plumber', 'shop: milk', 'to-do: to ring the plumber'],
    ['ring the plumber and book the MOT', 'to-do: to ring the plumber', 'to-do: to book the MOT'],
    ['add milk and eggs to the shopping list and remind dad to get petrol', 'shop: milk, eggs', 'remind dad: to get petrol'],
    ['mum and dad out friday night', 'event: Out | mum+dad | Fri 8/5 19:00-22:00'],
    ['Mum and Dad\'s anniversary 3 september', 'event: Mum and Dad\'s anniversary | mum+dad | Thu 3/9 | every year'],
    ['me and dad golf sunday 10am', 'event: Golf | charlie+dad | Sun 10/5 10:00-11:00'],
    ['harry & monty haircuts saturday 11am', 'event: Haircuts | harry+monty | Sat 9/5 11:00-12:00'],
    ['lunch with Harry\'s teacher friday', 'event: Lunch with Harry\'s teacher | charlie+harry | Fri 8/5'],
    ['- dentist thursday 3pm\n- buy milk\n- ring the bank', 'event: Dentist | charlie | Thu 7/5 15:00-16:00', 'shop: milk', 'to-do: to ring the bank'],
    ['1. haircut fri 10am\n2. bread\n3. tell dad his parcel came', 'event: Haircut | charlie | Fri 8/5 10:00-11:00', 'shop: bread', 'tell dad: his parcel came'],
    ['remind me to get milk and bread', 'to-do: to get milk and bread'],
    ['remind everyone it\'s gran\'s birthday on sunday', 'remind mum+dad+harry+monty: that it\'s gran\'s birthday on sunday'],
    ['remind mum to be ready at 6', 'remind mum: to be ready at 6'],
    ['remind harry at 7 to get dressed', 'asks: Is that 7am or 7pm? [7am / 7pm]'],
    ['remind me every tuesday to put the bins out', 'event: Put the bins out | charlie | Tue 12/5 | every week'],
    ['bins every other tuesday', 'event: Bins | charlie | Tue 12/5 | every fortnight'],
    ['gym mon wed fri 6am', 'event: Gym | charlie | Mon 11/5 6:00-7:00', 'event: Gym | charlie | Wed 13/5 6:00-7:00', 'event: Gym | charlie | Fri 8/5 6:00-7:00'],
    ['piano lesson every thursday at 4 starting 14 may', 'event: Piano lesson | charlie | Thu 14/5 16:00-17:00 | every week'],
    ['book club first monday of the month', 'asks: I can’t do “first monday of the month” yet. What’s closest? [Every week / Every fortnight / Every month]'],
    ['every 6 weeks haircut', 'asks: I can’t do “every 6 weeks” yet. What’s closest? [Every week / Every fortnight / Every month]'],
    ['take vitamins every day', 'to-do: to take vitamins every day'],
    ['work 9-5 friday', 'event: Work | charlie | Fri 8/5 9:00-17:00'],
    ['party 8pm to 1am saturday', 'event: Party | charlie | Sat 9/5 20:00-1:00'],
    ['party 2-4 on saturday 16th', 'event: Party | charlie | Sat 16/5 14:00-16:00'],
    ['wedding 12 june all day', 'event: Wedding | charlie | Fri 12/6'],
    ['train to London 07:42 friday', 'event: Train to London | charlie | Fri 8/5 7:42-8:42'],
    ['train friday 1742', 'event: Train | charlie | Fri 8/5 17:42-18:42'],
    ['meeting at 1530 tomorrow', 'event: Meeting | charlie | Thu 7/5 15:30-16:30'],
    ['holiday 3/8 to 17/8', 'event: Holiday | charlie | Mon 3/8 to Mon 17/8'],
    ['year 6 trip friday 9am', 'event: Year 6 trip | charlie | Fri 8/5 9:00-10:00'],
    ['size 4 shoes for harry', 'to-do: to size 4 shoes for harry'],
    ['u9s match sunday 10am', 'event: U9s match | charlie | Sun 10/5 10:00-11:00'],
    ['dentist a week on friday 10am', 'event: Dentist | charlie | Fri 15/5 10:00-11:00'],
    ['friday week dentist 2pm', 'event: Dentist | charlie | Fri 15/5 14:00-15:00'],
    ['dentist in 2 weeks', 'event: Dentist | charlie | Wed 20/5'],
    ['dentist tomorrow morning', 'event: Dentist | charlie | Thu 7/5 9:00-12:00'],
    ['friday evening meal with the smiths', 'event: Meal with the smiths | charlie | Fri 8/5 18:00-21:00'],
    ['halloween party 6pm', 'event: Halloween party | charlie | Sat 31/10 18:00-19:00'],
    ['christmas eve at nan\'s', 'event: Nan\'s | charlie | Thu 24/12'],
    ['easter monday lunch at gran\'s', 'event: Lunch at gran\'s | charlie | Mon 29/3'],
    ['mother\'s day lunch 1pm', 'event: Mother\'s day lunch | charlie | Sun 7/3 13:00-14:00'],
    ['exam on the 12th at 9', 'event: Exam | charlie | Tue 12/5 9:00-10:00'],
    ['exam 12th june 9am', 'event: Exam | charlie | Fri 12/6 9:00-10:00'],
    ['jabs at the doctors monday 9.20', 'event: Jabs at the doctors | charlie | Mon 11/5 9:20-10:20'],
    ['dr appointment tues 10.15 for monty', 'event: Doctor appointment | monty | Tue 12/5 10:15-11:15'],
    ['gp at 8.50 tomorrow', 'event: GP | charlie | Thu 7/5 8:50-9:50'],
    ['at 10 downing street friday 3pm', 'event: 10 downing street | charlie | Fri 8/5 15:00-16:00'],
    ['pay £12.50 for the trip friday', 'to-do: to pay £12.50 for the trip | from Fri 8/5 8:00'],
    ['theatre sat 7.30', 'event: Theatre | charlie | Sat 9/5 19:30-20:30'],
    ['breakfast at 8 saturday', 'event: Breakfast | charlie | Sat 9/5 8:00-9:00'],
    ['cinema 8 tonight', 'event: Cinema | charlie | Wed 6/5 20:00-21:00'],
    ['curry night friday', 'event: Curry night | charlie | Fri 8/5'],
    ['coffee morning wednesday 20 may 10am', 'event: Coffee morning | charlie | Wed 20/5 10:00-11:00'],
    ['sports day 11th june 1pm', 'event: Sports day | charlie | Thu 11/6 13:00-14:00'],
    ['put dentist in the calendar for friday 3pm', 'event: Dentist | charlie | Fri 8/5 15:00-16:00'],
    ['add dentist friday 3pm', 'event: Dentist | charlie | Fri 8/5 15:00-16:00'],
    ['add haircut to the diary tuesday 2pm', 'event: Haircut | charlie | Tue 12/5 14:00-15:00'],
    ['schedule a meeting with dad on friday at 4pm', 'event: Meeting with dad | charlie+dad | Fri 8/5 16:00-17:00'],
    ['im out tomorrow night', 'event: Out | charlie | Thu 7/5 19:00-22:00'],
    ['harry is at sam\'s house saturday', 'event: At sam\'s house | harry | Sat 9/5'],
    ['harry staying at sam\'s friday night', 'event: Staying at sam\'s | harry | Fri 8/5 19:00-22:00'],
    ['im allergic to nuts', 'asks: What shall I do with that? [Remember it / Tell everyone / Make it a to-do]'],
    ['harry\'s shoe size is 5', 'asks: What shall I do with that? [Remember it / Tell everyone / Make it a to-do]'],
    ['remember that gran is allergic to nuts', 'memory'],
    ['whats on tomorrow', 'question'],
    ['what time is football tomorrow', 'question'],
    ['when is harry\'s dentist', 'question'],
    ['how many sleeps til christmas', 'question'],
    ['do we have any milk', 'question'],
    ['does dad know about the party', 'question'],
    ['can you tell me what\'s on friday', 'question'],
    ['who\'s picking up monty', 'question'],
    ['what are we having for tea tomorrow', 'question'],
    ['should i bring a coat tomorrow', 'question'],
    ['sainsburys delivery between 6 and 7 tonight', 'event: Sainsburys delivery | charlie | Wed 6/5 18:00-19:00'],
    ['window cleaner coming at 9', 'event: Window cleaner coming | charlie | Wed 6/5 9:00-10:00'],
    ['boiler service 9am-1pm monday', 'event: Boiler service | charlie | Mon 11/5 9:00-13:00'],
    ['Harry\'s got football after school tomorrow', 'event: Football | harry | Thu 7/5 15:30-16:30'],
    ['early finish friday 1.30pm', 'event: Early finish | charlie | Fri 8/5 13:30-14:30'],
    ['school closes 22 may', 'event: School closes | harry+monty | Fri 22/5'],
    ['half term 25-29 may', 'event: Half term | harry+monty | Mon 25/5 to Fri 29/5'],
    ['dinner with the Smiths on Saturday at 7', 'event: Dinner with the Smiths | charlie | Sat 9/5 19:00-20:00'],
    ['book table for 4 friday 7pm', 'asks: Is that booked already? [Yes, add it to the calendar / No, remind me to do it]'],
    ['take monty to gran\'s saturday', 'event: Take monty to gran\'s | charlie+monty | Sat 9/5'],
    ['milk eggs bread butter', 'shop: milk, eggs, bread, butter'],
    ['we\'ve run out of nappies and wipes', 'shop: nappies, wipes'],
    ['i got bread', 'shop-off: bread'],
    ['get harry to tidy his room', 'remind harry: to tidy his room'],
    ['get dad a birthday card', 'to-do: to get dad a birthday card'],
    ['get petrol', 'to-do: to get petrol'],
    ['need stamps', 'asks: Is that for the shopping list? [Shopping list / My to-dos]'],
    ['want a new bike', 'to-do: to want a new bike'],
    ['at three o\'clock on friday vet', 'event: Vet | charlie | Fri 8/5 15:00-16:00'],
    ['vet friday at 3 p.m.', 'event: Vet | charlie | Fri 8/5 15:00-16:00'],
    ['tell mum urgent call me', 'tell mum: call me | urgent'],
    ['tell mum to call me. It’s urgent!', 'tell mum: to call me | urgent'],
    ['can dad pick me up from the station? urgent', 'ask dad: to pick me up from the station | urgent'],
    ['could mum wash my kit?', 'ask mum: to wash my kit'],
    ['can mum ring me? asap', 'ask mum: to ring me | urgent'],
    ['will dad be home tonight?', 'question'],
    ['is dad home? urgent', 'question'],
    ['tell mum happy birthday', 'tell mum: happy birthday'],
    ['mum: tea\'s ready', 'tell mum: tea\'s ready'],
    ['where are you', 'question'],
    ['kids swimming saturday 10am', 'event: Swimming | harry+monty | Sat 9/5 10:00-11:00'],
    ['the boys have haircuts at 4 on friday', 'event: Haircuts | harry+monty | Fri 8/5 16:00-17:00'],
    ['no school monday', 'event: No school | harry+monty | Mon 11/5'],
    ['harry has no football thursday', 'event: No football | harry | Thu 7/5'],
    ['swimming moved to thursday at 5', 'move: swimming | to thursday at 5'],
    ['football is now at 6', 'move: football | to at 6'],
    ['delete the haircut', 'cancel: haircut'],
  ],
  'Several at once, and times said every which way': [
    ['remind harry every sunday at 6pm to pack his bag', 'event: Pack his bag | harry | Sun 10/5 18:00-19:00 | every week'],
    ['harry football every tuesday 5pm and monty cubs every thursday 6pm', 'event: Football | harry | Tue 12/5 17:00-18:00 | every week', 'event: Cubs | monty | Thu 7/5 18:00-19:00 | every week'],
    ['Harry\'s got a dentist appointment on Thursday at 3 and Monty needs new shoes and can you ask Dad to get milk', 'event: Dentist appointment | harry | Thu 7/5 15:00-16:00', 'asks: Where shall I put that? [Shopping list / My to-dos]', 'ask dad: to get milk'],
    ['i need to be at work for 8 tomorrow', 'event: Work | charlie | Thu 7/5 8:00-9:00'],
    ['football sat 9.30 kick off, meet at 9', 'event: Football kick off | charlie | Sat 9/5 9:30-10:30 | Meet at 9'],
    ['harry\'s parents evening is thursday 21st may 5.40pm', 'event: Parents evening | harry | Thu 21/5 17:40-18:40'],
    ['swimming has changed to 5.30 on thursdays', 'move: swimming | to 5.30 on thursdays'],
    ['dinner party saturday 7.30pm', 'event: Dinner party | charlie | Sat 9/5 19:30-20:30'],
    ['Gran\'s coming for tea on sunday at 4', 'event: Gran\'s coming for tea | charlie | Sun 10/5 16:00-17:00'],
    ['tea with gran sunday', 'event: Tea with gran | charlie | Sun 10/5'],
    ['we\'re having friends round for dinner saturday 7pm', 'event: Having friends round for dinner | all | Sat 9/5 19:00-20:00'],
    ['monty has a party on sat 2-4pm at jump in, need a present', 'event: Party at jump | monty | Sat 9/5 14:00-16:00', 'to-do: to get a present'],
    ['don\'t forget harrys pe kit tomorrow', 'event: PE kit | harry | Thu 7/5'],
    ['harry pe kit tomorrow', 'event: PE kit | harry | Thu 7/5'],
    ['new year\'s day walk 11am', 'event: Walk | charlie | Fri 1/1 11:00-12:00'],
    ['school trip money due friday', 'event: School trip money due | charlie | Fri 8/5'],
    ['collect parcel from post office', 'to-do: to collect parcel from post office'],
    ['pick up milk on the way home', 'shop: milk'],
    ['pick up harry at 5', 'event: Pick up harry | harry | Wed 6/5 17:00-18:00'],
    ['picking harry up at 5 tomorrow', 'event: Picking harry up | harry | Thu 7/5 17:00-18:00'],
    ['dad picking up monty from cubs at 7:30 thursday', 'event: Picking up monty from cubs | dad+monty | Thu 7/5 19:30-20:30'],
    ['off to london on tuesday, back wednesday', 'event: Off to london | charlie | Tue 12/5 to Wed 13/5'],
    ['harry sleepover at jack\'s friday to saturday', 'event: Sleepover at jack\'s | harry | Fri 8/5 to Sat 9/5'],
    ['concert 19:30 on 21/5', 'event: Concert | charlie | Thu 21/5 19:30-20:30'],
    ['MOT due 14 march', 'event: MOT due | charlie | Sun 14/3'],
    ['the car needs its mot on friday 15th at 8.30', 'event: Car needs its MOT | charlie | Fri 15/5 8:30-9:30'],
    ['buy tickets for the panto', 'to-do: to buy tickets for the panto'],
    ['add eggs, flour and sugar, and remind me to bake a cake saturday', 'shop: eggs, flour, sugar', 'to-do: to bake a cake | from Sat 9/5 8:00'],
    ['tell dad and harry tea\'s at 6 then ask mum if she\'s back late', 'tell dad+harry: tea\'s at 6', 'ask mum: if she\'s back late'],
    ['Saturday: football 9am, party 2pm, dinner at gran\'s 6pm', 'event: Football | charlie | Sat 9/5 9:00-10:00', 'event: Party | charlie | Sat 9/5 14:00-15:00', 'event: Dinner at gran\'s | charlie | Sat 9/5 18:00-19:00'],
    ['fri 8 may 3.15pm orthodontist harry', 'event: Orthodontist | harry | Fri 8/5 15:15-16:15'],
    ['2pm tomorrow dentist', 'event: Dentist | charlie | Thu 7/5 14:00-15:00'],
    ['half day friday', 'event: Half day | charlie | Fri 8/5'],
    ['half term next week', 'asks: Which day next week? [Monday 11 May / Tuesday 12 May / Wednesday 13 May / Thursday 14 May / Friday 15 May / All week]'],
    ['end of term 17 july', 'event: End of term | charlie | Fri 17/7'],
    ['christmas shopping saturday', 'event: Christmas shopping | charlie | Sat 9/5'],
    ['harry back at 10 tonight', 'event: Back | harry | Wed 6/5 22:00-23:00'],
    ['be home by 6', 'to-do: to be home by 6'],
    ['dentist thurs at 3 not friday', 'event: Dentist | charlie | Thu 7/5 15:00-16:00'],
    ['urgent tell mum the boiler\'s broken', 'tell mum: the boiler\'s broken | urgent'],
    ['could you possibly remind dad about the car', 'remind dad: about the car'],
    ['message mum saying im on my way', 'tell mum: I’m on my way'],
    ['wake me up at 7 tomorrow', 'event: Wake me up | charlie | Thu 7/5 7:00-8:00'],
    ['swim', 'asks: What shall I do with “swim”? [Shopping list / My to-dos]'],
    ['no', 'chat'],
    ['appointment at the hospital on the 3rd at 11', 'event: Appointment at the hospital | charlie | Wed 3/6 11:00-12:00'],
    ['haircut in 3 days at 4', 'event: Haircut | charlie | Sat 9/5 16:00-17:00'],
    ['doctors 1st june 8.10am', 'event: Doctors | charlie | Mon 1/6 8:10-9:10'],
    ['meeting 11 to 12 tomorrow', 'event: Meeting | charlie | Thu 7/5 11:00-12:00'],
    ['piano 4-4.30 every weds', 'event: Piano | charlie | Wed 6/5 16:00-16:30 | every week'],
    ['karate tues & thurs 5-6', 'event: Karate | charlie | Tue 12/5 17:00-18:00', 'event: Karate | charlie | Thu 7/5 17:00-18:00'],
    ['the kids are off school friday', 'event: Off school | harry+monty | Fri 8/5'],
    ['dad is off work friday', 'event: Off work | dad | Fri 8/5'],
  ],
  'Harder ones': [
    ['Can you put Monty\'s swimming gala in for the 23rd at half 9', 'event: Swimming gala | monty | Sat 23/5 9:30-10:30'],
    ['Dad\'s on a course in Leeds Mon to Weds next week', 'event: On a course in Leeds | dad | Mon 11/5 to Wed 13/5'],
    ['Harry has a trial at the rugby club sunday 10.30, needs his gumshield', 'event: Trial at the rugby club | harry | Sun 10/5 10:30-11:30 | Needs his gumshield'],
    ['nan & grandad arriving sat about 2', 'event: Nan & grandad arriving | charlie | Sat 9/5 14:00-15:00'],
    ['We\'re having the boiler serviced on 19th May between 8 and 12', 'event: Having the boiler serviced | all | Tue 19/5 8:00-12:00'],
    ['mum at book club tonight till 10', 'event: At book club till 10 | mum | Wed 6/5 19:00-22:00'],
    ['Reminder: harry\'s trip money £15 due by monday', 'event: Trip money £15 due | harry | Mon 11/5'],
    ['bin day changed to thursday this week', 'move: bin day | to thursday this week'],
    ['charlie home for the weekend 15-17 may', 'event: Home for the weekend | charlie | Fri 15/5 to Sun 17/5'],
    ['pick up my prescription tomorrow', 'to-do: to pick up my prescription | from Thu 7/5 8:00'],
    ['can we have pizza on friday', 'asks: Who shall I ask? [Mum / Dad / Both]'],
    ['kids at grandma\'s all weekend', 'event: At grandma\'s | harry+monty | Sat 9/5 to Sun 10/5'],
    ['dentist for me and harry 2nd june 4pm', 'event: Dentist for me and harry | charlie+harry | Tue 2/6 16:00-17:00'],
    ['tennis lesson moved from 4 to 5', 'move: tennis lesson | to at 5'],
    ['i cant make dinner on friday', 'asks: Shall I let everyone know? [Tell everyone / Just a to-do for me]'],
    ['tell dad i cant make dinner friday', 'tell dad: i cant make dinner friday'],
    ['Is Dad picking me up?', 'question'],
    ['Ask Dad whether he\'s picking me up from training', 'ask dad: whether he\'s picking me up from training'],
    ['Harry finishes at 12 on Friday', 'event: Finishes | harry | Fri 8/5 12:00-13:00'],
    ['theres a school disco on friday 22nd from 6 till 7:30', 'event: School disco | charlie | Fri 22/5 18:00-19:30'],
    ['get mum to call me', 'remind mum: to call me'],
    ['We need to book flights', 'to-do: to book flights'],
    ['book flights for august', 'to-do: to book flights for august'],
    ['dog to the vet thurs 5.20', 'event: Dog to the vet | charlie | Thu 7/5 17:20-18:20'],
    ['feed the cat every morning', 'to-do: to feed the cat every morning'],
    ['monty tooth fell out', 'asks: What shall I do with that? [Remember it / Tell everyone / Make it a to-do]'],
    ['harry got a merit today', 'event: Merit | harry | Wed 6/5'],
    ['running late, tell mum', 'tell mum: running late'],
    ['tell mum running late', 'tell mum: running late'],
    ['dont let me forget to pay the milkman friday', 'to-do: to pay the milkman | from Fri 8/5 8:00'],
    ['i need a lift to the station at 6 tomorrow', 'asks: Who shall I ask? [Mum / Dad / Both]'],
    ['whos home for tea tonight', 'question'],
    ['2 pints of milk', 'shop: 2 pints of milk'],
    ['12 eggs and a loaf of bread', 'shop: 12 eggs, loaf of bread'],
    ['add ketchup, crisps for monty and washing powder to shopping list', 'shop: ketchup, crisps for monty, washing powder'],
    ['remind mum and dad about sports day', 'remind mum+dad: about sports day'],
    ['Mum\'s working from home tomorrow', 'event: Working from home | mum | Thu 7/5'],
    ['harry off sick today', 'event: Off sick | harry | Wed 6/5'],
    ['World book day thursday - monty needs a costume', 'event: World book day | charlie | Thu 7/5', 'asks: Where shall I put that? [Shopping list / My to-dos]'],
    ['year 9 options evening 14 may 6.30', 'event: Year 9 options evening | charlie | Thu 14/5 18:30-19:30'],
    ['inset day 1st june', 'event: Inset day | harry+monty | Mon 1/6'],
    ['meet jake at the park at 2 saturday', 'event: Meet jake at the park | charlie | Sat 9/5 14:00-15:00'],
    ['remind harry it\'s monty\'s birthday next tuesday', 'remind harry: that it\'s monty\'s birthday next tuesday'],
    ['dinner\'s at 6 tonight', 'event: Dinner | charlie | Wed 6/5 18:00-19:00'],
    ['wash harry\'s kit before saturday', 'to-do: to wash harry\'s kit before saturday'],
    ['let\'s go to the beach on sunday', 'event: Go to the beach | all | Sun 10/5'],
    ['bring forward the dentist to monday', 'move: dentist | to monday'],
    ['harry can\'t do football on saturday', 'asks: Shall I let everyone know? [Tell everyone / Just a to-do for me]'],
    ['what do i need to do today', 'question'],
    ['lunch 12.30 friday', 'event: Lunch | charlie | Fri 8/5 12:30-13:30'],
    ['night shift tonight', 'event: Night shift | charlie | Wed 6/5 19:00-22:00'],
    ['eye test 10am 12/5', 'event: Eye test | charlie | Tue 12/5 10:00-11:00'],
    ['12/5 eye test', 'event: Eye test | charlie | Tue 12/5'],
    ['ring school re monty\'s absence', 'to-do: to ring school re monty\'s absence'],
    ['quiz night at the pub thurs 8pm', 'event: Quiz night at the pub | charlie | Thu 7/5 20:00-21:00'],
    ['5 a side monday 8', 'asks: Is that 8am or 8pm? [8am / 8pm]'],
    ['harry karate 4 tomorrow', 'event: Karate | harry | Thu 7/5 16:00-17:00'],
    ['dad\'s birthday', 'asks: When is dad\'s birthday? [Not sure yet, make it a to-do]'],
    ['when\'s dad\'s birthday', 'question'],
    ['guitar lesson tuesdays 5.15 - 5.45pm', 'event: Guitar lesson | charlie | Tue 12/5 17:15-17:45 | every week'],
    ['flight BA123 at 14:05 on 3 aug', 'event: Flight BA123 | charlie | Mon 3/8 14:05-15:05'],
    ['remind us all to vote on thursday', 'remind mum+dad+harry+monty: to vote | from Thu 7/5 8:00'],
    ['tomorrow', 'asks: What’s happening then? []'],
    ['harry and monty need to tidy their rooms', 'remind harry+monty: to tidy their rooms'],
    ['remind mum and dad to sign the trip form', 'remind mum+dad: to sign the trip form'],
    ['ask mum, dad and harry to come to my show on friday at 7pm', 'ask mum+dad+harry: to come to my show on friday at 7pm | if yes: Come to Charlie’s show, Fri 8/5 19:00-20:00'],
    ['harry, monty and charlie dentist friday 10am', 'event: Dentist | harry+monty+charlie | Fri 8/5 10:00-11:00'],
  ],
};

const LETTERS = [
  ['where it is and what it’s called', `The school disco is in the hall on Friday 15 May from 6pm to 7.30pm.
Parents evening is in the main hall on Tuesday 19 May at 4pm.
School photos are on Thursday 21 May.
Year 5 will visit the Science Museum on Friday 12 June, leaving at 8.45am.`, [
    'School disco | Fri 15/5 18:00-19:30 | at the hall',
    'Parents evening | Tue 19/5 16:00-17:00 | at the main hall',
    'School photos | Thu 21/5',
    'Year 5 visit the Science Museum | Fri 12/6 8:45-9:45',
  ]],
  ['a deadline keeps to its day, whatever the next line says', 'Please return the trip slip by Friday 15 May. The trip leaves at 9am.', ['Deadline: Return the trip slip | Fri 15/5']],
  ['a list of dates', `Dates for your diary
Mon 11 May  Bank holiday, school closed
Weds 13 May 9.15am  Year 4 assembly
Fri 15 May 1.30-3.15pm  Sports afternoon
Thu 21 May 6pm Parents' evening
w/c 1 June  Assessment week
Friday 17 July  Last day of term, 1.15pm finish`, [
    'Bank holiday, school closed | Mon 11/5',
    'Year 4 assembly | Wed 13/5 9:15-10:15',
    'Sports afternoon | Fri 15/5 13:30-15:15',
    'Parents\' evening | Thu 21/5 18:00-19:00',
    'Assessment week | Mon 1/6 to Fri 5/6',
    'Last day of term | Fri 17/7 13:15-14:15',
  ]],
  ['the date on a line of its own', `Wednesday 13 May
Year 4 trip to the zoo
Coach leaves at 8.45am, back by 4pm

Friday 22 May
Non-uniform day (£1 donation)`, [
    'Year 4 trip to the zoo | Wed 13/5 8:45-16:00',
    'Non-uniform day (£1 donation) | Fri 22/5',
  ]],
  ['an invitation', `Dear Parents and Carers,
We are delighted to invite you to our Summer Concert on Thursday 18th June 2026. Doors open at 5.30pm for a 6pm start. Tickets cost £3 and must be ordered by Monday 8th June.
Please can children bring a named water bottle.
Kind regards, Mrs Smith`, [
    'Deadline: Tickets cost £3 and must be ordered | Mon 8/6 | Please can children bring a named water bottle.',
    'Summer Concert | Thu 18/6 17:30-18:30',
  ]],
  ['three dates in one sentence', `Swimming lessons will take place on 9th, 16th and 23rd June from 1.30pm to 2.30pm. Children need a costume, towel and hat.`, [
    'Swimming lessons | Tue 9/6 13:30-14:30',
    'Swimming lessons | Tue 16/6 13:30-14:30',
    'Swimming lessons | Tue 23/6 13:30-14:30 | Children need a costume, towel and hat.',
  ]],
  ['the day and date don’t match', `Reminder: the school photographer is in on Friday 14 May. Please wear full uniform.`, [
    'School photographer | Thu 14/5 | Please wear full uniform. | check: The 14th is a Thursday, not a Friday.',
  ]],
  ['numbers for dates', `12/05/26 Year 6 SATs begin
18/05/26 - 22/05/26 Book week
05/06/2026 INSET day - school closed to pupils`, [
    'Year 6 SATs begin | Tue 12/5',
    'Book week | Mon 18/5 to Fri 22/5',
    'INSET day - school closed to pupils | Fri 5/6',
  ]],
  ['a message from the club', `Hi all, training is moved to Thursday this week, 6-7pm at the rec. Match on Sunday, meet 9.30 for a 10.15 kick off. Subs due by Friday please.`, [
    'Training | Thu 7/5 18:00-19:00',
    'Deadline: Subs due | Fri 8/5',
    'Match | Sun 10/5 9:30-10:30',
  ]],
  ['leaving and coming back', `Please return the slip by Friday 15 May. The trip is on Tuesday 2 June. We will leave at 9.00 and return at 3.00.`, [
    'Deadline: Return the slip | Fri 15/5',
    'Trip | Tue 2/6 9:00-15:00',
  ]],
  ['an appointment', `Subject: Your appointment

Dear Harry, your appointment is on 21/05/2026 at 14:20 at Riverside Surgery, 12 High Street. Please arrive 10 minutes early. Call 01234 567890 to change it.`, [
    'Your appointment | Thu 21/5 14:20-15:20 | at the riverside surgery',
  ]],
  ['a booking', `Booking confirmed
Check-in: Friday 7 August 2026 from 4pm
Check-out: Friday 14 August 2026 by 10am
Sea View Cottage`, [
    'Check-in | Fri 7/8 16:00-17:00',
    'Check-out | Fri 14/8 10:00-11:00',
  ]],
  ['a newsletter', `PTA news: the summer fair is Saturday 20 June, 12-3pm on the school field. Cake donations welcome on Friday 19 June. The disco for Years 3 and 4 is on 26 June, 5.30-7pm, £2 entry.`, [
    'Cake donations welcome | Fri 19/6',
    'Summer fair | Sat 20/6 12:00-15:00',
    'Disco for Years 3 and 4 | Fri 26/6 17:30-19:00',
  ]],
  ['term dates', `Autumn term starts: Thursday 3 September
Half term: Monday 26 October to Friday 30 October
Term ends: Friday 18 December
Spring term: 5 January 2027 - 26 March 2027`, [
    'Autumn term starts | Thu 3/9',
    'Half term | Mon 26/10 to Fri 30/10',
    'Term ends | Fri 18/12',
    'Spring term | Tue 5/1 to Fri 26/3',
  ]],
];

for (const [group, lines] of Object.entries(SAID)) {
  test(group, async (t) => {
    for (const [said, ...want] of lines) await t.test(said, () => assert.deepEqual(understand(said, ctx(group.endsWith('(Mum typing)') ? 'mum' : 'charlie')).map((p) => show(p.r)), want));
  });
}

test('every choice it offers settles the question', () => {
  for (const [said] of Object.values(SAID).flat()) {
    for (const { r } of understand(said, ctx())) {
      for (const o of r.options || []) {
        const out = understand(o.text, ctx());
        assert.equal(out.length, 1, `"${o.text}" came out as ${out.length} things`);
        assert.notEqual(out[0].r.question, r.question, `"${o.text}" asks the same thing again`);
        assert.ok(!['unknown', 'question'].includes(out[0].r.type), `"${o.text}" wasn't understood`);
      }
    }
  }
});

test('typing the answer instead of tapping one', () => {
  const settle = (said, typed) => show(understand(withAnswer(understand(said, ctx())[0].r, typed), ctx())[0].r);
  assert.equal(settle('dentist', 'thursday 3pm'), 'event: Dentist | charlie | Thu 7/5 15:00-16:00');
  assert.equal(settle('harry thursday 3pm', 'dentist'), 'event: Dentist | harry | Thu 7/5 15:00-16:00');
  assert.equal(settle('harry training wednesdays 6pm until half term', '22 may'), 'event: Training | harry | Wed 6/5 18:00-19:00 | every week until Fri 22/5');
  assert.equal(settle('countdown to our holiday', '14 august'), 'countdown: Holiday | Fri 14/8');
});

test('nothing odd makes it fall over', () => {
  for (const x of ['', '   ', '...', '?', '!!!', '🎉', '99', '3', 'at', 'on', 'and', ', ,', '32/13', '99:99', 'at 99', '0/0/0', 'every', 'remind', 'ask mum', 'tell', 'and and and', 'between', 'a'.repeat(3000), 'milk, '.repeat(200), '((([[[', '\\d+', '$&', '\n\n', '10/10', '5-', '-5', 'to-do:', 'every every monday monday']) {
    assert.ok(Array.isArray(understand(x, ctx())), x);
  }
});

const letter = (raw) => parseLetter(raw, ctx('mum')).map((e) => `${e.title} | ${when(e)}${e.location ? ` | at the ${e.location.toLowerCase()}` : ''}${e.notes ? ` | ${e.notes}` : ''}${e.check ? ` | check: ${e.check}` : ''}`);
for (const [name, raw, want] of LETTERS) test(`letter: ${name}`, () => assert.deepEqual(letter(raw), want));

test('shopping goes in the right aisle', () => {
  for (const [thing, aisle] of [['Eggs', 'Fridge'], ['Loo roll', 'Household'], ['Fish fingers', 'Frozen'], ['Ice cream', 'Frozen'], ['Bananas', 'Fruit & veg'], ['Strawberries', 'Fruit & veg'], ['Yoghurts', 'Fridge'], ['Nappies', 'Household'], ['Bread rolls', 'Bakery'], ['Stamps', 'Other']]) assert.equal(aisleFor(thing), aisle, thing);
});

test('facts without "that", and dinners on named days', () => {
  const one = (x) => understand(x, ctx())[0];
  assert.deepEqual(one('remember the wifi code is on the fridge'), { text: 'remember that the wifi code is on the fridge', r: { type: 'memory' } });
  assert.equal(one('remember to ring the school').r.type, 'relay');
  assert.equal(one('remember the milk').r.type === 'memory', false);
  assert.equal(one('dinner boxing day leftovers').r.type, 'meal');
  assert.equal(one('dinner boxing day leftovers').r.title, 'leftovers');
  assert.equal(one('dinner with gran boxing day').r.type, 'event');
  assert.equal(one('dinner new years eve at 7pm').r.type, 'event');
});
