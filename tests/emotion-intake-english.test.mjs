import test from 'node:test'
import assert from 'node:assert/strict'
import { LEXICON_WORDS, askedSelf, wordsInText, categoryOf, featureFlags, scoreTurn, classifyClause } from '../packages/emotion-intake/index.js'

test('中文整回合基线及对应英文的证据、写入、时刻', () => {
  const flags = { first_person: 1, degree: 'mild', negation: 0, question: 0, rhetorical: 0, reported: 0, punct_bucket: 'plain' }
  const original = {
    otherEvidence: ['累'], selfEvidence: ['难过'], transferEvidence: [], otherFeatures: flags, selfFeatures: flags,
    cues: [{ source: 'self_felt', dim: 'v', value: -0.15, strong: true, a: 1 }],
    write: { dim: 'v', value: -0.15, source: 'self_felt', a: 1 }, moment: true, sources: ['other_evidence', 'self_felt']
  }
  assert.deepEqual(scoreTurn({ otherText: '我有点累', selfText: '我也有点难过' }), original)
  const turn = scoreTurn({ otherText: 'I am a bit tired.', selfText: 'I feel a little sad too.' })
  assert.deepEqual(turn, { ...original, otherEvidence: ['tired'], selfEvidence: ['sad'] })
  assert.doesNotMatch(JSON.stringify(turn), /\p{Script=Han}/u)
})

test('每个中文候选都有同类别的英语词，英文证据可按同一词表归类', () => {
  const chinese = LEXICON_WORDS.filter(w => /\p{Script=Han}/u.test(w))
  assert.equal(chinese.length, 58)
  for (const [i, word] of chinese.entries()) {
    const english = LEXICON_WORDS[chinese.length + i]
    assert.match(english, /^[a-z ']+$/)
    assert.equal(categoryOf(english), categoryOf(word), word)
    assert.deepEqual(wordsInText(english), [english])
    if (categoryOf(word).startsWith('body_')) {
      assert.equal(scoreTurn({ selfText: 'I feel ' + english }).write.value, categoryOf(word) === 'body_pos' ? 0.15 : -0.15)
    }
  }
  assert.deepEqual(wordsInText('I feel really tired.'), ['tired'])
  assert.deepEqual(wordsInText('retired'), [])
  assert.equal(featureFlags("I'm not tired.").negation, 1)
  assert.equal(featureFlags('She said I was sad.').reported, 1)
})

test('直接喜恶、强弱自感、因果和评价与中文同权重', () => {
  for (const [other, self, prev, zhOther, zhSelf] of [
    ['I like you.', '', false, '我喜欢你', ''],
    ['I love you!', '', false, '我爱你', ''],
    ['I like this.', '', false, '我喜欢这个', ''],
    ["I'm not fond of you.", '', false, '我不太喜欢你', ''],
    ["I don't have feelings for you.", '', false, '我没有喜欢你', ''],
    ["I don't like you.", '', false, '我不喜欢你', ''],
    ['I hate you.', '', false, '我讨厌你', ''],
    ['I do not love you anymore.', '', false, '我不爱你了', ''],
    ['', 'I’m happy!', false, '', '我开心'],
    ['', "I'm feeling anxious.", false, '', '我焦虑'],
    ['', 'You make me feel safe.', false, '', '你让我安心'],
    ['', 'A bit tired.', true, '', '有点累'],
    ['', 'I feel sad!!!', false, '', '我难过！！！']
  ]) {
    const turn = scoreTurn({ otherText: other, selfText: self, prevAskedSelf: prev })
    assert.ok(turn.write, other + self)
    assert.deepEqual(turn.write, scoreTurn({ otherText: zhOther, selfText: zhSelf, prevAskedSelf: prev }).write)
    assert.doesNotMatch(JSON.stringify(turn), /\p{Script=Han}/u)
  }
  assert.ok(askedSelf('How are you feeling?'))
  assert.ok(askedSelf('Are you tired?'))
  assert.equal(askedSelf('How is she feeling?'), false)
  assert.equal(scoreTurn({ selfText: 'Very tired.' }).write, null)
  assert.equal(scoreTurn({ otherText: 'I feel sad.' }).write, null)
  assert.deepEqual(classifyClause('It sounds good.', { speaker: 'self' }).evidence, [{ word: 'sounds good', strong: false }])
})

test('转述、引用、条件、举例、否定和其他体验者均不触发，问过感受也一样', () => {
  for (const text of [
    'She is sad.', 'He likes you.', 'My friend is tired.', 'I think you are happy.', 'I know he is anxious.',
    "I'm not tired.", 'I never feel sad.', "I don't feel happy.", 'I am no longer angry.', "I don't hate you.",
    'If I am tired, I rest.', 'Suppose I like you.', 'For example, I am sad.', 'Example: I love you.',
    'She said, “I am tired.”', 'He said: I like you.', '"I love you"', '“I’m happy!”', "They wrote, 'I feel sad.'",
    'I feel happy?', 'I like your book.', 'I am retired.', 'The room is warm.', 'I feel like she is tired.',
    '举例，I am sad.', 'For example,\nI feel sad.', "I'm tired of waiting.", 'I like you, she said.'
  ]) {
    for (const speaker of ['self', 'other']) {
      const r = scoreTurn({ [speaker + 'Text']: text, prevAskedSelf: true })
      assert.deepEqual([r.write, r.cues, r.moment, r.sources], [null, [], false, []], text)
      assert.equal(classifyClause(text, { speaker, prevAskedSelf: true }).cue, null, text)
    }
  }
})
