let contractRequest

function chatMessages (messages) {
  const result = []
  for (const { role, content } of messages) {
    if (typeof content === 'string') {
      result.push({ role, content })
      continue
    }
    const text = content.filter(block => block.type === 'text').map(block => block.text).join('\n')
    const calls = content.filter(block => block.type === 'tool_use').map(block => ({
      id: block.id, type: 'function', function: { name: block.name, arguments: JSON.stringify(block.input) }
    }))
    for (const block of content.filter(block => block.type === 'tool_result')) {
      result.push({ role: 'tool', tool_call_id: block.tool_use_id, content: block.content })
    }
    if (calls.length) result.push({ role, content: text || null, tool_calls: calls })
    else if (text) result.push({ role, content: text })
  }
  return result
}

function responsesInput (messages) {
  const result = []
  for (const { role, content } of messages) {
    if (typeof content === 'string') result.push({ role, content })
    else for (const block of content) {
      if (block.type === 'text') result.push({ role, content: block.text })
      if (block.type === 'tool_use') result.push({ type: 'function_call', call_id: block.id, name: block.name, arguments: JSON.stringify(block.input) })
      if (block.type === 'tool_result') result.push({ type: 'function_call_output', call_id: block.tool_use_id, output: block.content })
      if (block.type === 'openai_reasoning') result.push({ type: 'reasoning', id: block.id, encrypted_content: block.encrypted_content, summary: block.summary || [] })
    }
  }
  return result
}

function toolUse (id, name, args) {
  const input = JSON.parse(args || '{}')
  if (!id || !name || !input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid tool call from model.')
  return { type: 'tool_use', id, name, input }
}

export async function send (settings, { model, provider, messages }, signal) {
  if (!contractRequest) contractRequest = fetch(new URL('../../ai-tool-contract.json', import.meta.url).href)
    .then(response => { if (!response.ok) throw new Error('Unable to load AI tool definitions.'); return response.json() })
    .catch(error => { contractRequest = null; throw error })
  const { tools, system } = await contractRequest
  const functions = tools.map(tool => ({ name: tool.name, description: tool.description, parameters: tool.input_schema }))
  const headers = { 'Content-Type': 'application/json' }
  let path, body
  if (provider === 'claude') {
    path = 'messages'
    headers['x-api-key'] = settings.key
    headers['anthropic-version'] = '2023-06-01'
    headers['anthropic-dangerous-direct-browser-access'] = 'true'
    body = { model, system, tools, messages, max_tokens: 8192 }
  } else {
    headers.Authorization = 'Bearer ' + settings.key
    if (provider === 'gpt') {
      path = 'responses'
      body = { model, instructions: system, store: false, include: ['reasoning.encrypted_content'], input: responsesInput(messages),
        tools: functions.map(fn => ({ type: 'function', ...fn, strict: false })), max_output_tokens: 8192 }
    } else {
      path = 'chat/completions'
      body = { model, messages: [{ role: 'system', content: system }, ...chatMessages(messages)],
        tools: functions.map(fn => ({ type: 'function', function: fn })), max_tokens: 8192 }
    }
  }
  const url = settings.base.replace(/\/+$/, '')
  const viaSite = url === 'https://api.pixmoving.net' || url === 'https://api.pixmoving.net/v1'
  const endpoint = viaSite ? '/ai-gateway/v1/' + path : url + (url.endsWith('/v1') ? '/' : '/v1/') + path
  let response
  try {
    response = await fetch(endpoint, {
      method: 'POST', signal, headers, body: JSON.stringify(body), credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error(viaSite ? 'Cannot reach the AI gateway through this PandaUI site.' : 'Cannot reach the AI gateway. Check the API address, network, and browser cross-origin access.')
  }
  if (!response.ok) throw new Error('AI gateway returned HTTP ' + response.status + '. Check the saved API settings and model access.')
  if (viaSite && !response.headers.get('content-type')?.includes('json')) throw new Error('Configure /ai-gateway/ on the PandaUI web server.')
  const data = await response.json()
  if (provider === 'claude') return data
  const content = []
  if (provider === 'gpt') {
    if (data.status && data.status !== 'completed') throw new Error('AI response ' + data.status)
    for (const item of data.output || []) {
      if (item.type === 'function_call') content.push(toolUse(item.call_id, item.name, item.arguments))
      if (item.type === 'reasoning' && item.encrypted_content) content.push({ ...item, type: 'openai_reasoning' })
      for (const block of item.content || []) {
        if (block.type === 'output_text' || block.type === 'refusal') content.push({ type: 'text', text: block.text || block.refusal })
      }
    }
  } else {
    const message = data.choices?.[0]?.message || {}
    if (message.reasoning_content) content.push({ type: 'reasoning', text: message.reasoning_content })
    if (message.content) content.push({ type: 'text', text: message.content })
    for (const call of message.tool_calls || []) content.push(toolUse(call.id, call.function.name, call.function.arguments))
  }
  if (!content.some(block => block.type === 'text' || block.type === 'tool_use')) throw new Error('AI gateway returned no text or tool calls.')
  const usage = data.usage
  return { content, stop_reason: content.some(block => block.type === 'tool_use') ? 'tool_use' : 'end_turn',
    usage: usage && { input_tokens: usage.input_tokens ?? usage.prompt_tokens, output_tokens: usage.output_tokens ?? usage.completion_tokens } }
}
