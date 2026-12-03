# Reflection

## Describe your process. At a high level, how did you go about creating this project?

I first had to come up with a good idea, and I just brainstormed with Claude for a little bit, but I actually ended up coming with a nice idea without AI help. Then I just worked with AI to come up with more concretely how I wanted the project to work, what core features I wanted, and we figured out like the connecting lines feature from that brainstorming session. Then we went into drafting the spec doc, and went through some iterations of that. Finally after having a clear idea as well as the doc, I used a coding agent to begin implementation. Throughout the development process I tested a bunch and had my agent make many changes as well as fixes.

## What AI tools and strategies did you use? What models did you choose, and were you using them in a browser chat, in something like Cursor, in the command line, etc? Did you use an agentic process like in HW10, or something else?

I used Claude chat and Claude code, I had a mix of using the desktop app as well as the CLI. 

## Why did you make the choices above?

I made these choices because this workflow is what I'm used to and it hasn't really ever failed me in terms of getting good results efficiently.

## Where did AI get it wrong?

At first it hard coded some of the UI elements, for example the tab on the top was hard coded to be the same height everytime. However when we load a new tab that includes more than the sample tabs, it would get cut off vertically since it was hardcoded.

## What changed from your pre-113 approach?

I actually pay attention to really getting the spec doc correct before building, as well as working with skills makes the UI much better.

## What might you do with this project with more time?

This project was actually originally going to be way bigger in my mind. It wasn't meant to be guitar only I want to expand this to all kinds of instruments where it's easy to get a clear view of the notes, such as all the orchestra string instruments (violin, viola, cello, bass, etc.), and even other band instruments (sax, trumpet, trombone, flute, clarinet, etc.) Originally I also wanted to make it a mobile app, and I think that would be a cool next step as well, since I can really improve the finger tracking functionality using the depth camera on phones.