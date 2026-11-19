import './style.css'
import { startGame } from './game/game'

const app = document.querySelector('#app')
if (!(app instanceof HTMLElement)) throw new Error('找不到游戏画面')
startGame(app)
