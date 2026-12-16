import { createRouter, createWebHistory, type RouterHistory } from 'vue-router'
import HomeView from './views/HomeView.vue'
import CustomersView from './views/CustomersView.vue'
import WorkshopView from './views/WorkshopView.vue'
import CheckInView from './views/CheckInView.vue'
import PlanningView from './views/PlanningView.vue'
import PartsView from './views/PartsView.vue'
import RepairView from './views/RepairView.vue'
import MyDayView from './views/MyDayView.vue'
import QuoteView from './views/QuoteView.vue'
import ReportsView from './views/ReportsView.vue'

export const routes = [
  { path: '/', component: HomeView },
  { path: '/customers', component: CustomersView },
  { path: '/my-day', name: 'my-day', component: MyDayView },
  { path: '/workshop', component: WorkshopView },
  { path: '/workshop/check-in', component: CheckInView },
  { path: '/planning', component: PlanningView },
  { path: '/parts', component: PartsView },
  { path: '/reports', component: ReportsView },
  { path: '/repairs/:id', component: RepairView },
  // the customer's link: no navigation to the workshop pages
  { path: '/quote/:code', component: QuoteView, meta: { public: true } },
]

export function makeRouter(history: RouterHistory = createWebHistory()) {
  return createRouter({ history, routes })
}

export default makeRouter()
