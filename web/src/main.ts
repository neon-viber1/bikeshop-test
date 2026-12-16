import { createApp } from 'vue'
import App from './App.vue'
import './i18n'
import router from './router'

createApp(App).use(router).mount('#app')
