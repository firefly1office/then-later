# Learning from experience: thirteen offline rounds

[中文](../reports/learning-zh.md) · The part you can use: [then-later-learning](../../packages/learning/README.en.md)

We wanted to know one thing. Can a character learn from the days it has lived, act differently the next time something similar comes up, say what that was based on, and have it taken back?

We tried thirteen rounds on December 27, 2026. Everything ran offline. The people, letters and materials were invented, and nobody's real records were used. Except in round 12, a script made the choices, not a language model.

## The result first

**The mechanism works. There is no evidence that learning makes the character do better.**

- What works: a few choices that really happened can change which memory comes first next time. Take one of them back and the order returns at once. Seal a memory and whatever was learned from it stops counting.
- What did not: the only time a real language model lived through the days, it met none of the six criteria written in advance.
- The biggest gap is not in the code. This way of learning has to know how things turned out. What can prove that *this* was the memory needed at that moment? Ordinary conversation almost never tells you. An "mm-hm" does not, and a character's own reflections cannot testify for themselves. We found only three things that count: the person picked one back up on their own, chose one on their own, or explicitly quoted one. Not all learning has to work this way. It is just the road these thirteen rounds took.

So only a small piece went into the package, its code was rewritten, and by default it only watches. The rest is written down here for anyone who wants to go further.

## The thirteen rounds

| | What we tried | What held up | What did not, or was never checked | In the package? |
|---:|---|---|---|---|
| 1 | Can later results change the order of old memories? | A few independent results change what comes first next time. Take them back and it returns | In the demo both memories were written in the same millisecond, and it learned. With the real writer they were tens of milliseconds apart, that looked like a second difference, and it learned nothing. Moving it into the package turned up two more big problems, described below the table | Rewritten, yes |
| 2 | Record the choice first, let the result arrive later | Three kinds of question learn separately. It survives a restart in SQLite. Sealing stops it, unsealing restores it | Where the later results come from stayed unsolved | The ideas; the code was rewritten |
| 3 | Make a guess, then test it against later results | Written, and read through once | Never run | No |
| 4 | Notice words that keep coming back in the days lived, and suggest something to try | Written, and read through once | Never run | No |
| 5 | Is there continuity after a version change? | One view can be doubted, changed or corrected, each with its source. Earlier consent has to be asked for again; a refusal always stands | It can only say that the records connect, not that it is "still the same one" | No |
| 6 | Association, and learning how to learn | Adjusts its own method within a narrow range and keeps an unadjusted copy to compare with | Whether it helps was not measured | No |
| 7 | Was the material delivered, and who quoted it later? | At an invented receiving end, every check written in advance passed | Delivered does not mean read. Quoted does not mean agreed with | Recognizing quotes |
| 8 | Not recalled: was it never written down, or could it not be found? | The two can be told apart and fixed separately | The scenes were hard-coded | No |
| 9 | Notice a difference, try it out, then decide whether to use it | You can like a change and still decide not to use it | Same as above | No |
| 10 | Was the correct guess caused by the tool itself? | A device with a motor that pushes water guessed where a paper boat would drift for twelve days, all correct. Without that day's motor: seven | The water was invented and the motor was put there on purpose | One rule stayed: what they were shown does not count as their own choice |
| 11 | Plug it into an isolated host | From the same start, one path allowed it and one refused. In the next twelve days they chose differently on five | Both paths were scripts that always took the first menu item | No |
| 12 | Let a real language model live the days | See below | None of the six criteria met. Verdict: not enough evidence | No |
| 13 | Keep imagined futures apart from things really done | Private ideas do not mix with what was done, and days go on without any | The ideas were scripted. When the private notebook filled up, it once wiped the whole period. Fixed later | No |

## What moving it into the package turned up

After the code from the first two rounds was adapted for the package, an AI that had not written it reviewed it, and we tried it on many kinds of made-up people. Two big problems came up:

- With three or more candidates, it could never learn about unfinished memories or ones that carry exact words. It only knew how to compare two.
- When people mostly choose what the search already puts first, it learned the wrong thing and swapped out right answers. For a made-up person who takes the first item 60% of the time, the second 25% and the third 15%, the first item was right 60% of the time to begin with and only 30 to 40% after learning.

Neither showed in the demo or in the tests we had. Two memories and three identical choices happened to be exactly the case it could handle.

So we stopped patching and rewrote it. It now compares any number of candidates, and it changes the order only when its own order really beats the search's.

A second review of the rewrite found one more big one. Ask something clear, such as "is the base of the lantern finished?", and after learning the base of the woodcut could come first. Among the made-up people it had learned something about, clear questions went from always right to right half the time. Now an item can move up only if it matches every word of the question that the first one matches. The last review found that it still could not tell before from after, or chapter 3 from chapter 4. That is fixed too. The price is that it helps less often when memories are long.

The numbers for this version on made-up people are in [the package guide](../../packages/learning/README.en.md), and one command reproduces them.

## The lesson from thirteen rounds

From round 3 on, each round added layers on top of the last, and from round 7 on, almost all the input was hard-coded fiction. More layers brought no more evidence that anything was learned better. The lesson for us: run the cheapest version for real once, then decide whether to build on it.

## Round 12: no sign that the real model learned

Four invented harbors, eight days each. Every day two of the activities carried a pattern. One pattern brought back shells, the other an empty basket, and within each pair of harbors the good pattern was reversed. After eight days the patterns moved to two different activities, to see whether it had learned the pattern or was only repeating what it had done. Then 24 such new opportunities were each asked with four versions of "the past", 128 calls in total (32 living, 96 comparing). The model was a low-precision build of Qwen3.5-4B running on an ordinary processor.

| The past it was shown | Picked the good one | Picked the bad one | Picked one without a pattern | Rested |
|---|---:|---:|---:|---:|
| As it happened | 5 | 5 | 14 | 0 |
| Outcomes hidden | 9 | 8 | 4 | 3 |
| Outcomes swapped | 7 | 8 | 9 | 0 |
| No past | 12 | 12 | 0 | 0 |

Had it learned, the first row would show clearly more good picks than bad ones, and swapping would reverse that. Every row is about half and half. With a past to look at, it avoided the patterned activities more often, but not in the useful direction.

This is one small model, asked in one way, only a few times. That is why the verdict was "not enough evidence". We did not try a larger one.

## Compared with other work

Others have already drawn rules from experience and tested them against later events, and others have already changed retrieval order from feedback. We do not claim to be first. In our search we did not find these combined: explicit quotes as the evidence, recomputing from scratch when evidence is withdrawn, and sealed memories taking what was learned from them out of use. Not finding it is not the same as it not existing.

## If you want to go further

- What is missing most is how things turned out. What else in ordinary conversation can prove that *this* was the memory needed, without taking the model's word for it?
- Repeat the round 12 comparison with a larger model. Keep all three controls: hidden, swapped and none.
- Do not learn from imagined things as if they had been done. For why that is hard, see [The concert never happened. The score changed anyway.](continuity.md)
