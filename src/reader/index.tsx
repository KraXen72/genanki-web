import '../index.css';
import './reader.css';
import { render } from 'solid-js/web';
import { initializeTheme } from '../theme';
import { Reader } from './Reader';

initializeTheme();
render(() => <Reader />, document.getElementById('root')!);
