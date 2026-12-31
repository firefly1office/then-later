// Only for tests. Return a deterministic selection or abstain. Never contact a model.
export async function localReply(_url, options) {
  const body = JSON.parse(options.body)
  if (body.input) {
    const data = body.input.map((line, index) => ({ index, embedding: [1, Number(line.includes('灯会'))] }))
    return Response.json({ data })
  }
  const prompt = JSON.parse(body.messages[1].content)
  const pick = (prompt.记录 || []).findIndex(r => JSON.stringify(r).includes('周六去青槐灯会')) + 1
  const answer = {
    premise: { slot: '约定', claim: '周六去青槐灯会', actual: '周六去青槐灯会', passage: pick, verdict: pick ? '成立' : '缺证' },
    comparison: { actual: '周六去青槐灯会', unsupported: '', verdict: '一致' },
    evidence: { quote: '周六去青槐灯会', verdict: '支持' }
  }[body.response_format?.json_schema?.name]
  const content = answer ? JSON.stringify(answer) : body.grammar?.includes('AB') ? 'B' : String(pick)
  return Response.json({ choices: [{ message: { content }, logprobs: { content: [{ logprob: 0 }] } }] })
}
