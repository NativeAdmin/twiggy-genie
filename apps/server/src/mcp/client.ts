import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { inputs, outputs, rejection, type Name, type Arguments, type Result, type Failure } from './contracts.js'

type Reply<N extends Name> = {ok:true, data:Result<N>} | {ok:false, data:Failure}

// Endpoint and credential come from trusted server configuration/session state only.
export async function connectCommerce(endpoint:URL, token:string, discover=true) {
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
    (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' &&
      ['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname)))) throw new Error('invalid_mcp_endpoint')
  const client = new Client({name:'twiggy-commerce-client',version:'1.0.0'})
  const transport = new StreamableHTTPClientTransport(endpoint,{
    requestInit:{headers:{Authorization:'Bearer '+token},redirect:'error'},
    fetch:(url,options)=>fetch(url,{...options,redirect:'error',signal:AbortSignal.any([
      AbortSignal.timeout(12000),...(options?.signal?[options.signal]:[]),
    ])}),
  })
  try {
    await client.connect(transport)
    // Genie already shares the server contracts and validates every input and output below.
    // External callers still discover the advertised tools by default.
    const tools = discover ? (await client.listTools()).tools : []
    async function call<N extends Name>(name:N,args:Arguments<N>):Promise<Reply<N>> {
      if (!Object.hasOwn(inputs,name) || !inputs[name].safeParse(args).success)
        return {ok:false,data:{error:'invalid_input'}}
      // Send original wire units. Only the server converts INR to paise for commerce.
      try {
        const result = await client.callTool({name,arguments:args})
        if (result.isError) return {ok:false,data:rejection.parse(result.structuredContent)}
        return {ok:true,data:outputs[name].parse(result.structuredContent) as Result<N>}
      } catch { throw new Error('mcp_call_failed') }
    }
    return {tools,call,close:()=>client.close()}
  } catch {
    await client.close().catch(()=>{})
    throw new Error('mcp_connection_failed')
  }
}
