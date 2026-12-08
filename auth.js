/* StudyBoard V7 account layer.
   Uses Supabase Auth + Postgres Row Level Security. Only the public anon/publishable key belongs here. */
(() => {
  const $ = id => document.getElementById(id);
  const url = window.STUDYBOARD_SUPABASE_URL || '';
  const key = window.STUDYBOARD_SUPABASE_ANON_KEY || '';
  const configured = url.startsWith('https://') && !url.includes('YOUR-PROJECT') && key && !key.includes('YOUR_SUPABASE');
  let client = null, currentUser = null, currentRole = null;

  function message(text, error=false) {
    const el=$('authMessage'); if(el){el.textContent=text;el.style.color=error?'#b42318':'';}
  }
  function setVisible(id, yes){ const el=$(id); if(el)el.classList.toggle('hidden',!yes); }
  function safeText(el, text){ if(el)el.textContent=text; }

  if (!window.supabase?.createClient) {
    message('Account service could not load. Check your internet connection and reload.', true);
    return;
  }
  if (!configured) {
    message('Account setup is not connected yet. A project owner must add the Supabase project URL and public anon/publishable key to supabase-config.js. No passwords or activity are sent anywhere in this preview.');
    $('signUpBtn').disabled=true; $('signInBtn').disabled=true;
    return;
  }
  client = window.supabase.createClient(url,key,{
    auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}
  });

  window.studyboardGetAccessToken = async () => {
    const {data:{session}} = await client.auth.getSession();
    return session?.access_token || null;
  };
  async function profileFor(user){
    const {data,error}=await client.from('profiles').select('role,display_name,preferred_language').eq('id',user.id).maybeSingle();
    if(error) throw error;
    return data || {role:user.user_metadata?.role || 'student',display_name:user.user_metadata?.display_name || '',preferred_language:'English'};
  }
  async function refreshAccount(){
    const {data:{user}}=await client.auth.getUser();
    currentUser=user;
    if(!user){
      currentRole=null;
      setVisible('authForms',true);setVisible('signedInPanel',false);
      safeText($('accountState'),'Not signed in');
      return;
    }
    const profile=await profileFor(user);
    currentRole=profile.role;
    if(profile.preferred_language && $('language')) $('language').value=profile.preferred_language;
    setVisible('authForms',false);setVisible('signedInPanel',true);
    safeText($('accountState'),'Signed in · '+currentRole);
    safeText($('signedInText'),'Signed in as '+(profile.display_name || user.email || 'your account')+'. Your activity is linked to this account when cloud history is enabled.');
    setVisible('studentLinkTools',currentRole==='student');
    setVisible('parentLinkTools',currentRole==='parent');
    if(currentRole==='parent') await loadLinkedStudents();
    if(currentRole==='student'){ await loadOwnHistoryStatus(); await loadConnectedParents(); }
  }
  async function loadLinkedStudents(){
    const target=$('linkedStudents'); if(!target)return;
    target.textContent='Loading approved student links…';
    const {data,error}=await client.from('student_parent_links').select('student_id,created_at').eq('parent_id',currentUser.id);
    if(error){target.textContent='Could not load linked students. Check the database setup.';return;}
    if(!data?.length){target.textContent='No students have approved a link yet.';return;}
    target.replaceChildren();
    for(const link of data){
      const {data:profile}=await client.from('profiles').select('display_name').eq('id',link.student_id).maybeSingle();
      const section=document.createElement('div');section.className='lesson';
      const heading=document.createElement('b');heading.textContent=profile?.display_name || 'Student account';
      const desc=document.createElement('p');desc.className='muted';desc.textContent='Approved link · '+new Date(link.created_at).toLocaleDateString();
      const actions=document.createElement('div');actions.className='row';
      const btn=document.createElement('button');btn.className='secondary';btn.textContent='View recent learning activity';
      const unlink=document.createElement('button');unlink.className='ghost';unlink.textContent='Disconnect student';
      unlink.onclick=async()=>{
        if(!confirm('Disconnect this student account? You will lose access to its learning activity.'))return;
        const {error}=await client.from('student_parent_links').delete().eq('student_id',link.student_id).eq('parent_id',currentUser.id);
        if(error){history.textContent='Could not disconnect this account.';return;}
        await loadLinkedStudents();
      };
      actions.append(btn,unlink);
      const history=document.createElement('div');history.className='status';history.style.marginTop='9px';
      btn.onclick=async()=>{
        history.textContent='Loading activity…';
        const {data:events,error}=await client.from('learning_events').select('event_type,subject,created_at').eq('user_id',link.student_id).order('created_at',{ascending:false}).limit(30);
        if(error){history.textContent='Activity could not be loaded.';return;}
        history.textContent=events?.length?events.map(e=>`${new Date(e.created_at).toLocaleString()} — ${labelEvent(e.event_type)}${e.subject?' · '+e.subject:''}`).join('\n'):'No saved learning activity yet.';
      };
      section.append(heading,desc,actions,history);target.append(section);
    }
    const cloud=$('parentCloudHistory');
    if(cloud){
      cloud.replaceChildren();
      const title=document.createElement('h3');title.textContent='Linked student activity';
      const note=document.createElement('p');note.className='muted';note.textContent='Your approved student accounts are listed in the secure account panel above. Open StudyBoard and use “View recent learning activity” beside a student.';
      cloud.append(title,note);
    }
  }
  async function loadConnectedParents(){
    const target=$('connectedParents'); if(!target || !currentUser)return;
    const {data,error}=await client.from('student_parent_links').select('parent_id,created_at').eq('student_id',currentUser.id);
    if(error){target.textContent='Could not load linked parent accounts.';return;}
    if(!data?.length){target.textContent='No parent account is connected yet.';return;}
    target.replaceChildren();
    for(const link of data){
      const {data:profile}=await client.from('profiles').select('display_name').eq('id',link.parent_id).maybeSingle();
      const line=document.createElement('div');line.className='lesson';
      const name=document.createElement('b');name.textContent=profile?.display_name || 'Parent / guardian';
      const remove=document.createElement('button');remove.className='ghost';remove.textContent='Disconnect parent';
      remove.onclick=async()=>{
        if(!confirm('Disconnect this parent account? They will no longer be able to view your saved learning activity.'))return;
        const {error}=await client.from('student_parent_links').delete().eq('student_id',currentUser.id).eq('parent_id',link.parent_id);
        if(error){message('Could not disconnect this account.',true);return;}
        await loadConnectedParents();message('Parent account disconnected.');
      };
      line.append(name,document.createTextNode(' · '),remove);target.append(line);
    }
  }
  async function loadOwnHistoryStatus(){
    const {count,error}=await client.from('learning_events').select('*',{count:'exact',head:true}).eq('user_id',currentUser.id);
    if(!error) message(`Signed in. ${count||0} learning activity records are saved to your account.`);
  }
  function labelEvent(type){return ({session_started:'Learning session started',ai_help_requested:'AI help requested',work_submitted:'Work submitted'})[type]||'Learning activity';}

  $('signUpBtn').onclick=async()=>{
    const email=$('accountEmail').value.trim(),password=$('accountPassword').value,role=$('accountRole').value,name=$('accountName').value.trim();
    if(!email||password.length<8){message('Enter a valid email and a password with at least 8 characters.',true);return;}
    if(role==='parent' && !name){message('Please add a display name for the parent account.',true);return;}
    $('signUpBtn').disabled=true;message('Creating your account…');
    const {data,error}=await client.auth.signUp({email,password,options:{data:{role,display_name:name,preferred_language:localStorage.getItem('sb5_language') || $('language').value || 'English'}}});
    $('signUpBtn').disabled=false;
    if(error){message(error.message,true);return;}
    if(data.session){message('Account created. You are signed in.');await refreshAccount();}
    else message('Account request created. Check the email inbox for the verification link, then return here and sign in. Some projects require email verification before access is enabled.');
  };
  $('signInBtn').onclick=async()=>{
    const email=$('accountEmail').value.trim(),password=$('accountPassword').value;
    if(!email||!password){message('Enter your email and password.',true);return;}
    $('signInBtn').disabled=true;message('Signing in…');
    const {error}=await client.auth.signInWithPassword({email,password});
    $('signInBtn').disabled=false;
    if(error){message(error.message,true);return;}
    message('Signed in successfully.');await refreshAccount();
  };
  $('forgotPasswordBtn').onclick=async()=>{
    const email=$('accountEmail').value.trim();
    if(!email){message('Enter the email address for your account first.',true);return;}
    const {error}=await client.auth.resetPasswordForEmail(email,{redirectTo:window.location.origin+window.location.pathname});
    message(error?'Password reset could not be sent: '+error.message:'If that email belongs to an account, a password reset link has been sent.',!!error);
  };
  $('signOutBtn').onclick=async()=>{const {error}=await client.auth.signOut();if(error)message(error.message,true);else{message('You have signed out.');await refreshAccount();}};
  $('resetPasswordBtn').onclick=async()=>{
    const email=$('accountEmail').value.trim() || currentUser?.email;
    if(!email){message('Enter the email address for your account first.',true);return;}
    const {error}=await client.auth.resetPasswordForEmail(email,{redirectTo:window.location.origin+window.location.pathname});
    message(error?error.message:'If that email belongs to an account, a password reset link has been sent.',!!error);
  };
  $('deleteAccountBtn').onclick=async()=>{
    if(!confirm('Permanently delete your StudyBoard account and its saved activity? This cannot be undone.'))return;
    const btn=$('deleteAccountBtn');btn.disabled=true;message('Deleting your account…');
    const {error}=await client.functions.invoke('delete-account',{body:{}});
    btn.disabled=false;
    if(error){message('Deletion could not be completed. Ask the project owner to check the delete-account function.',true);return;}
    await client.auth.signOut();message('Your account deletion request was completed.');await refreshAccount();
  };
  $('makeParentCode').onclick=async()=>{
    const btn=$('makeParentCode');btn.disabled=true;safeText($('parentCodeResult'),'Creating a one-time code…');
    const {data,error}=await client.rpc('create_parent_invite');
    btn.disabled=false;
    if(error){safeText($('parentCodeResult'),'Could not create a code: '+error.message);return;}
    safeText($('parentCodeResult'),'Share this code privately with your student: '+data+'\nIt expires after 24 hours and can only be used once.');
  };
  $('acceptParentCode').onclick=async()=>{
    const code=$('parentInviteCode').value.trim().replace(/\s/g,'').toUpperCase();
    if(!code){message('Enter the one-time code from your parent or guardian.',true);return;}
    const {error}=await client.rpc('accept_parent_invite',{invite_code:code});
    if(error){message('Could not link the accounts: '+error.message,true);return;}
    $('parentInviteCode').value='';message('Parent account connected. Your parent can now view your saved learning activity.');await loadConnectedParents(); 
  };

  // Only event type, broad subject, and mode are saved. Never save prompts, answers, PDF contents,
  // email addresses, or free-text chat in the learning history.
  async function record(type){
    if(!currentUser)return;
    const subject=$('subject')?.value||null, mode=document.body.classList.contains('playful')?'playful':'professional';
    const {error}=await client.from('learning_events').insert({user_id:currentUser.id,event_type:type,subject,mode});
    if(error) console.warn('StudyBoard activity was not saved:',error.message);
  }
  const originalBump=window.bump;
  if(typeof originalBump==='function'){
    window.bump=function(kind){
      originalBump(kind);
      const type=({begun:'session_started',requested:'ai_help_requested',submitted:'work_submitted'})[kind];
      if(type)record(type);
    };
  }
  $('saveNewPassword').onclick=async()=>{
    const password=$('newPassword').value;
    if(password.length<8){message('Use at least 8 characters for the new password.',true);return;}
    const {error}=await client.auth.updateUser({password});
    if(error){message(error.message,true);return;}
    $('newPassword').value='';setVisible('passwordRecovery',false);message('Your password has been updated.');
  };
  $('parentDash').onclick=()=>{
    if(currentRole==='parent') $('accountPanel').scrollIntoView({behavior:'smooth',block:'start'});
    else $('parentModal').classList.remove('hidden');
  };
  $('language').addEventListener('change',async()=>{
    if(!currentUser)return;
    const {error}=await client.from('profiles').update({preferred_language:$('language').value}).eq('id',currentUser.id);
    if(error)message('Language changed on this device, but could not be saved to your account.',true);
  });
  client.auth.onAuthStateChange((event,session)=>{
    if(event==='PASSWORD_RECOVERY')setVisible('passwordRecovery',true);
    currentUser=session?.user||null;
    setTimeout(()=>refreshAccount().catch(e=>message('Account profile could not be loaded. Check the database setup.',true)),0);
  });
  refreshAccount().catch(e=>message('Account setup is incomplete. Apply the included SQL file and check your project settings.',true));
})();
