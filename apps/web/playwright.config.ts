import {defineConfig} from '@playwright/test'
const baseURL='http://127.0.0.1:3180'
export default defineConfig({
  testDir:'./e2e',testMatch:'**/*.pw.ts',workers:1,timeout:90000,expect:{timeout:20000},
  outputDir:'../../test-results',reporter:'list',
  use:{baseURL,actionTimeout:15000,trace:'off',screenshot:'off',video:'off',viewport:{width:1440,height:960}},
  webServer:[
    {command:'node --import tsx e2e/backend.mjs',url:'http://127.0.0.1:3181/ready',timeout:90000},
    {command:'npm run start -- -p 3180',url:baseURL+'/login',timeout:90000,
      env:{WEB_ORIGIN:baseURL,BACKEND_ORIGIN:'http://127.0.0.1:3181'}},
  ],
})
