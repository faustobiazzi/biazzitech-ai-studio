import io,json,os,unittest
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
from unittest.mock import patch
import provider_router as r
class Resp:
 headers={"Content-Type":"text/event-stream"}
 def __iter__(self): return iter([b'data: {"model":"m","choices":[{"delta":{"content":"Oi "}}]}\n',b'data: {"choices":[{"delta":{"content":"mundo"}}]}\n',b'data: [DONE]\n'])
 def close(self): pass
class T(unittest.TestCase):
 def test_stream_events_real_chunks(self):
  ev=[]
  with patch.object(r,"open_chat",return_value=(Resp(),{"provider":"x","provider_label":"X","model":"m"})):
   data,info=r.chat_completion_progress({"model":"auto","messages":[]},on_event=ev.append)
  self.assertEqual(data["choices"][0]["message"]["content"],"Oi mundo")
  self.assertEqual([e["chars"] for e in ev if e["stage"]=="streaming"],[0,3,8])
 def test_ui_accessible_bubble(self):
  js=open(os.path.join(ROOT,"ui/studio.js"),encoding="utf-8").read();srv=open(os.path.join(ROOT,"studio_server.py"),encoding="utf-8").read()
  for x in ["aria-live","chatProgressBubble","progress:true","cancelActiveTask('chat')","decorridos"]:self.assertIn(x,js)
  for x in ['"stage":"lore"','"stage":"context"','chat_completion_progress','application/x-ndjson']:self.assertIn(x,srv)
if __name__=="__main__":unittest.main()
